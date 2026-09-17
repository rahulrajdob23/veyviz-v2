/* eslint-disable @typescript-eslint/no-explicit-any */
import { TopologyDomainService } from './topology.service';

describe('TopologyDomainService retained responsibilities', () => {
  const originalInternalToken = process.env.INTERNAL_SERVICE_TOKEN;
  const originalDeviceIdentityToken = process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = 'test-device-identity-token';
  });

  afterEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = originalInternalToken;
    process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = originalDeviceIdentityToken;
    jest.restoreAllMocks();
  });

  function build(overrides: Record<string, unknown> = {}) {
    const dependency = (name: string, fallback: unknown = {}) => overrides[name] ?? fallback;
    return new TopologyDomainService(
      dependency('agents') as any,
      dependency('cameras') as any,
      dependency('sites') as any,
      dependency('zones') as any,
      dependency('polygons') as any,
      dependency('cameraCalibrations') as any,
      dependency('features') as any,
      dependency('iam') as any,
      dependency('referenceValidation') as any,
      dependency('topologySync') as any,
      dependency('cameraCalibrationFrames') as any,
      dependency('cameraCalibrationReadiness') as any,
      dependency('aiRuleCriteria') as any,
      dependency('drawingRevisions') as any,
      dependency('runtimeConfigRefresh') as any,
      dependency('tenantPurgeService') as any,
    );
  }

  const envelope = { internalToken: 'test-internal-token', tenantId: 'tenant-a' };
  const deviceIdentityEnvelope = {
    internalToken: 'test-device-identity-token',
    tenantId: 'tenant-a',
  };

  it('delegates inventory mutations to topology-owned services', async () => {
    const sites = { upsert: jest.fn().mockResolvedValue({ id: 'site-a' }) };
    const zones = { upsert: jest.fn().mockResolvedValue({ id: 'zone-a' }) };
    const cameras = { upsert: jest.fn().mockResolvedValue({ id: 'camera-a' }) };
    const service = build({ sites, zones, cameras });

    await service.sitesUpsert({ ...envelope, body: { id: 'site-a' } });
    await service.zonesUpsert({ ...envelope, body: { id: 'zone-a' } });
    await service.camerasUpsert({
      ...envelope,
      actorId: 'admin-a',
      body: { id: 'camera-a' },
    });

    expect(sites.upsert).toHaveBeenCalledWith({ id: 'site-a' }, 'tenant-a');
    expect(zones.upsert).toHaveBeenCalledWith({ id: 'zone-a' }, 'tenant-a');
    expect(cameras.upsert).toHaveBeenCalledWith(
      { id: 'camera-a' },
      'tenant-a',
      'admin-a',
      expect.any(Object),
      undefined,
    );
  });

  it('serves drawing, calibration, and feature operations', async () => {
    const polygons = { list: jest.fn().mockResolvedValue({ data: [] }) };
    const cameraCalibrations = { getForCamera: jest.fn().mockResolvedValue({ data: null }) };
    const features = { list: jest.fn().mockResolvedValue({ data: [] }) };
    const service = build({ polygons, cameraCalibrations, features });

    await service.polygonsList({ ...envelope, cameraId: 'camera-a' });
    await service.cameraCalibrationGet({ ...envelope, registryId: 'camera-a' });
    await service.featuresList(envelope);

    expect(polygons.list).toHaveBeenCalledWith('tenant-a', 'camera-a');
    expect(cameraCalibrations.getForCamera).toHaveBeenCalledWith('tenant-a', 'camera-a');
    expect(features.list).toHaveBeenCalledWith('tenant-a');
  });

  it('exposes topology sync snapshot and delta reads', async () => {
    const topologySync = {
      getSnapshot: jest.fn().mockResolvedValue({ cursor: '4' }),
      listChanges: jest.fn().mockResolvedValue({ cursor: '5' }),
    };
    const service = build({ topologySync });

    await service.topologySyncSnapshot(envelope);
    await service.topologySyncChanges({
      ...envelope,
      after: '4',
      limit: 25,
      entityTypes: ['camera', 'device', 'site'],
    });

    expect(topologySync.getSnapshot).toHaveBeenCalledWith('tenant-a');
    expect(topologySync.listChanges).toHaveBeenCalledWith('tenant-a', '4', 25, ['camera', 'site']);
  });

  it('keeps only narrow owner-facing inventory reference validation', async () => {
    const referenceValidation = {
      validateIdentityMappings: jest.fn().mockResolvedValue({ valid: true }),
      resolveCamera: jest.fn().mockResolvedValue({ camera: { id: 'camera-a' } }),
    };
    const service = build({ referenceValidation });

    await service.deviceIdentityReferencesValidate({
      ...envelope,
      body: {
        agents: ['agent-a'],
        cameras: [{ cameraId: 'camera-a', agentId: 'agent-a' }],
      },
    });
    await service.cameraLiveReferenceResolve({
      ...envelope,
      body: { tenantId: 'tenant-a', cameraId: 'camera-a', agentId: 'agent-a' },
    });

    expect(referenceValidation.validateIdentityMappings).toHaveBeenCalledWith(
      'tenant-a',
      ['agent-a'],
      [{ cameraId: 'camera-a', agentId: 'agent-a' }],
    );
    expect(referenceValidation.resolveCamera).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      cameraId: 'camera-a',
      agentId: 'agent-a',
    });
  });

  it('rebuilds only the requested tenant snapshot before requesting its MQTT ACL generation', async () => {
    const runtimeConfigRefresh = {
      requestAclRefresh: jest.fn().mockResolvedValue({ generation: 42 }),
    };
    const service = build({ runtimeConfigRefresh });

    const response = await service.runtimeConfigAclDeviceIdentityProjection({
      ...deviceIdentityEnvelope,
      body: { eventId: 'event-a' },
    });

    expect(runtimeConfigRefresh.requestAclRefresh).toHaveBeenCalledWith(
      'device_identity.runtime_projection_requested.v1',
      'tenant-a',
      'event-a',
    );
    expect(response).toEqual({
      data: { tenantId: 'tenant-a', eventId: 'event-a', generation: 42 },
    });
  });

  it('rejects runtime projection requests without an event id', async () => {
    const runtimeConfigRefresh = { requestAclRefresh: jest.fn() };
    const service = build({ runtimeConfigRefresh });

    await expect(
      service.runtimeConfigAclDeviceIdentityProjection({
        ...deviceIdentityEnvelope,
        body: {},
      }),
    ).rejects.toThrow('eventId is required');
    expect(runtimeConfigRefresh.requestAclRefresh).not.toHaveBeenCalled();
  });

  it('rejects the generic token for the Device Identity projection contract', async () => {
    const runtimeConfigRefresh = { requestAclRefresh: jest.fn() };
    const service = build({ runtimeConfigRefresh });

    await expect(
      service.runtimeConfigAclDeviceIdentityProjection({
        ...envelope,
        body: { eventId: 'event-a' },
      }),
    ).rejects.toThrow('invalid internal token for device identity service');
    expect(runtimeConfigRefresh.requestAclRefresh).not.toHaveBeenCalled();
  });

  it('rejects calls without the internal service token', async () => {
    const service = build({ features: { list: jest.fn() } });
    await expect(service.featuresList({ tenantId: 'tenant-a' })).rejects.toThrow(
      'invalid internal token',
    );
  });

  it('delegates topology.tenant.purge to the purge service, guarded by the internal token', async () => {
    const tenantPurgeService = {
      purgeTenant: jest.fn().mockResolvedValue({ ok: true, deleted: { agents: 3 } }),
    };
    const service = build({ tenantPurgeService });

    const result = await service.tenantPurge({ ...envelope, purgeId: 'purge-1' });

    expect(tenantPurgeService.purgeTenant).toHaveBeenCalledWith('tenant-a');
    expect(result).toEqual({ ok: true, deleted: { agents: 3 } });
  });

  it('refuses topology.tenant.purge without the internal service token', async () => {
    const tenantPurgeService = { purgeTenant: jest.fn() };
    const service = build({ tenantPurgeService });

    await expect(service.tenantPurge({ tenantId: 'tenant-a', purgeId: 'purge-1' })).rejects.toThrow(
      'invalid internal token',
    );
    expect(tenantPurgeService.purgeTenant).not.toHaveBeenCalled();
  });
});
