import { RuntimeConfigRefreshService } from './runtime-config-refresh.service';

describe('RuntimeConfigRefreshService owner compatibility boundary', () => {
  const snapshot = {
    id: RuntimeConfigRefreshService.GLOBAL_STATE_ID,
    generation: 13,
    appliedGeneration: 13,
    aclPending: false,
    processorPending: false,
    transcoderPending: false,
    requestedByActions: ['cameras.upsert'],
    inProgress: false,
  };

  function owner(overrides: Partial<Record<string, jest.Mock>> = {}) {
    return {
      requestRefresh: overrides.requestRefresh ?? jest.fn().mockResolvedValue(snapshot),
      getState: overrides.getState ?? jest.fn().mockResolvedValue(snapshot),
      waitForAppliedGeneration:
        overrides.waitForAppliedGeneration ?? jest.fn().mockResolvedValue(snapshot),
      publishTopologySnapshot:
        overrides.publishTopologySnapshot ?? jest.fn().mockResolvedValue({ version: 1 }),
    };
  }

  function cameras(rows: Array<Record<string, unknown>> = []) {
    return {
      find: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnThis(),
        sort: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue(rows),
      }),
    };
  }

  function deviceIdentity() {
    return {
      loadTenantSnapshot: jest.fn().mockResolvedValue({
        devices: [{ tenantId: 'tenant-a', deviceId: 'device-1', mqttIdentityEnabled: true }],
        agentBindings: [{ tenantId: 'tenant-a', deviceId: 'device-1', agentId: 'agent-1' }],
        cameraBindings: [
          {
            tenantId: 'tenant-a',
            deviceId: 'device-1',
            cameraId: 'cam-01',
            agentId: 'agent-1',
          },
        ],
      }),
    };
  }

  it('delegates every refresh command to the runtime-config owner', async () => {
    const ownerBackend = owner();
    const service = new RuntimeConfigRefreshService(
      cameras() as never,
      deviceIdentity() as never,
      { ownerBackend } as never,
    );

    await service.requestAclRefresh('device.enroll');
    await service.requestProcessorRefresh('cameras.upsert');
    await service.requestTranscoderRefresh('cameras.upsert');

    expect(ownerBackend.requestRefresh).toHaveBeenNthCalledWith(1, ['acl'], 'device.enroll');
    expect(ownerBackend.requestRefresh).toHaveBeenNthCalledWith(2, ['processor'], 'cameras.upsert');
    expect(ownerBackend.requestRefresh).toHaveBeenNthCalledWith(
      3,
      ['transcoder'],
      'cameras.upsert',
    );
  });

  it('forwards current AI associations and explicitly clears them after owner unlink', async () => {
    const ownerBackend = owner();
    const identity = deviceIdentity();
    const association = {
      tenantId: 'tenant-a',
      connectorDeviceId: 'device-1',
      connectorAgentId: 'agent-1',
      serviceClientId: 'v41_acl_ai',
      associationVersion: 2,
      enabled: true,
    };
    identity.loadTenantSnapshot.mockResolvedValue({
      devices: [],
      agentBindings: [],
      cameraBindings: [],
      aiWakeAssociations: [association],
    });
    const service = new RuntimeConfigRefreshService(
      cameras() as never,
      identity as never,
      { ownerBackend } as never,
    );
    await service.requestRefresh(['acl'], 'device_identity.ai_assignment_changed.v1', 'tenant-a');
    expect(
      ownerBackend.publishTopologySnapshot.mock.calls[0][0].snapshot.aiWakeAssociations,
    ).toEqual([association]);
    identity.loadTenantSnapshot.mockResolvedValue({
      devices: [],
      agentBindings: [],
      cameraBindings: [],
      aiWakeAssociations: [],
    });
    await service.requestRefresh(['acl'], 'device_identity.ai_assignment_changed.v1', 'tenant-a');
    expect(
      ownerBackend.publishTopologySnapshot.mock.calls[1][0].snapshot.aiWakeAssociations,
    ).toEqual([]);
  });

  it('waits through the owner and never falls back to topology persistence', async () => {
    const ownerBackend = owner();
    const service = new RuntimeConfigRefreshService(
      cameras() as never,
      deviceIdentity() as never,
      { ownerBackend } as never,
    );

    await expect(service.requestAclRefreshAndWait('device.bootstrap-token.issue')).resolves.toEqual(
      snapshot,
    );
    expect(ownerBackend.waitForAppliedGeneration).toHaveBeenCalledWith(['acl'], 13, undefined);
  });

  it('fails closed when the owner is unavailable', async () => {
    const ownerBackend = owner({
      requestRefresh: jest.fn().mockRejectedValue(new Error('runtime-config owner unavailable')),
    });
    const service = new RuntimeConfigRefreshService(
      cameras() as never,
      deviceIdentity() as never,
      { ownerBackend } as never,
    );

    await expect(service.requestAclRefresh('device.enroll')).rejects.toThrow(
      'runtime-config owner unavailable',
    );
  });

  it('publishes a non-empty tenant camera snapshot before runtime reconciliation', async () => {
    const ownerBackend = owner();
    const cameraModel = cameras([
      {
        tenantId: 'tenant-a',
        id: 'camera-registry-1',
        cameraId: 'cam-01',
        agentId: 'agent-1',
        permitted: true,
        streamPolicy: { sdEnabled: true },
      },
    ]);
    const service = new RuntimeConfigRefreshService(
      cameraModel as never,
      deviceIdentity() as never,
      { ownerBackend } as never,
    );

    await service.requestRefresh(['processor', 'transcoder'], 'cameras.upsert', 'tenant-a');

    expect(ownerBackend.publishTopologySnapshot).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        version: expect.any(Number),
        sourceEventId: expect.any(String),
        snapshot: {
          aiWakeAssociations: [],
          devices: [{ tenantId: 'tenant-a', deviceId: 'device-1', mqttIdentityEnabled: true }],
          agentBindings: [{ tenantId: 'tenant-a', deviceId: 'device-1', agentId: 'agent-1' }],
          cameraBindings: [
            expect.objectContaining({
              tenantId: 'tenant-a',
              deviceId: 'device-1',
              cameraId: 'cam-01',
            }),
          ],
          cameras: [
            expect.objectContaining({
              tenantId: 'tenant-a',
              id: 'camera-registry-1',
              cameraId: 'cam-01',
            }),
          ],
        },
      }),
    );
    expect(ownerBackend.requestRefresh).toHaveBeenCalledWith(
      ['processor', 'transcoder'],
      'cameras.upsert',
    );
  });

  it('uses one event id for the tenant snapshot and idempotent owner refresh', async () => {
    const ownerBackend = owner();
    const service = new RuntimeConfigRefreshService(
      cameras([
        {
          tenantId: 'tenant-a',
          id: 'camera-registry-1',
          cameraId: 'cam-01',
          agentId: 'agent-1',
        },
      ]) as never,
      deviceIdentity() as never,
      { ownerBackend } as never,
    );

    await service.requestAclRefresh(
      'device_identity.runtime_projection_requested.v1',
      'tenant-a',
      'event-a',
    );

    expect(ownerBackend.publishTopologySnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-a', sourceEventId: 'event-a' }),
    );
    expect(ownerBackend.requestRefresh).toHaveBeenCalledWith(
      ['acl'],
      'device_identity.runtime_projection_requested.v1',
      'event-a',
    );
  });

  it('fails closed without a complete Device Identity snapshot', async () => {
    const ownerBackend = owner();
    const unavailableDeviceIdentity = {
      loadTenantSnapshot: jest.fn().mockRejectedValue(new Error('device-identity unavailable')),
    };
    const service = new RuntimeConfigRefreshService(
      cameras([
        { tenantId: 'tenant-a', id: 'camera-1', cameraId: 'cam-1', agentId: 'agent-1' },
      ]) as never,
      unavailableDeviceIdentity as never,
      { ownerBackend } as never,
    );

    await expect(service.requestRefresh(['acl'], 'device.bootstrap', 'tenant-a')).rejects.toThrow(
      'device-identity unavailable',
    );
    expect(ownerBackend.publishTopologySnapshot).not.toHaveBeenCalled();
    expect(ownerBackend.requestRefresh).not.toHaveBeenCalled();
  });
});
