import { TopologyDomainService } from './topology.service';

describe('Published measurement work discovery', () => {
  const envelope = { internalToken: 'test-internal-token', tenantId: 'tenant-a' };
  const original = process.env.INTERNAL_SERVICE_TOKEN;
  const originalFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
  beforeEach(() => {
    delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.INTERNAL_SERVICE_TOKEN = envelope.internalToken;
  });
  afterEach(() => {
    if (original === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = original;
    if (originalFile === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    else process.env.INTERNAL_SERVICE_TOKEN_FILE = originalFile;
  });

  it('discovers supported bindings from an issued camera projection and refuses a changed issuance', async () => {
    const scope = { tenantId: 'tenant-a', registryId: 'registry-a' };
    const camera = { id: 'registry-a', cameraId: 'camera-a', agentId: 'agent-a', siteId: 'site-a',
      enabledAiRuleIntents: ['count_zone', 'queue_zone', 'dwell_zone'] };
    const projection = { ...scope, cameraId: camera.cameraId, siteId: camera.siteId, calibrationVersion: 2,
      projectionSeq: 4, projectedAt: '2026-11-01T00:00:00.000Z',
      bindings: [
        ['count-b', 'count_zone', 'occupancy'], ['count-a', 'count_zone', 'occupancy'],
        ['queue-a', 'queue_zone', 'queue_depth'], ['queue-b', 'queue_zone', 'occupancy'],
        ['dwell-a', 'dwell_zone', 'dwell'], ['disabled', 'queue_zone', 'queue_depth'],
      ].map(([id, intent, measurementKind]) => ({
        ...scope, siteId: camera.siteId, calibrationVersion: 2, measurementBindingId: id,
        measurementKind, intent, enabled: id !== 'disabled',
      })) };
    const service: TopologyDomainService = Object.create(TopologyDomainService.prototype);
    Object.assign(service, {
      referenceValidation: { resolveMeasurementWorkCamera: jest.fn().mockResolvedValue(camera) },
      drawingRevisions: { readProjection: jest.fn().mockResolvedValue({ data: projection }) },
    });
    const readIssuedProjection = jest.fn().mockResolvedValue({ ...projection, projectedAt: '2026-10-31T00:00:00.000Z' });
    Object.assign(service, { measurementOutput: { readIssuedProjection } });
    const request = { ...envelope, body: { measurementWorkDiscovery: scope } };
    const legacy = await service.deviceIdentityReferencesValidate(request);
    expect(legacy).toMatchObject({ measurementBindingIds: ['count-a', 'count-b', 'dwell-a', 'queue-a', 'queue-b'],
      countingBindingIds: ['count-a', 'count-b'] });
    expect(legacy).not.toHaveProperty('eligibleBindingIds');
    const versioned = { ...request, body: { ...request.body, measurementWorkDiscoveryVersion: 2 } };
    await expect(service.deviceIdentityReferencesValidate(versioned)).resolves.toMatchObject({
      countingBindingIds: ['count-a', 'count-b'], eligibleBindingIds: ['count-a', 'count-b', 'queue-a', 'queue-b'],
    });
    camera.enabledAiRuleIntents = ['count_zone'];
    await expect(service.deviceIdentityReferencesValidate(versioned)).resolves.toMatchObject({ eligibleBindingIds: ['count-a', 'count-b'] });
    camera.enabledAiRuleIntents = ['queue_zone'];
    await expect(service.deviceIdentityReferencesValidate(versioned)).resolves.toMatchObject({ eligibleBindingIds: ['queue-a', 'queue-b'] });
    camera.enabledAiRuleIntents = [];
    await expect(service.deviceIdentityReferencesValidate(request)).resolves.toMatchObject({ countingBindingIds: [] });
    await expect(service.deviceIdentityReferencesValidate(versioned)).resolves.toMatchObject({ eligibleBindingIds: [] });
    readIssuedProjection.mockResolvedValueOnce({ ...projection, bindings: projection.bindings.slice(1) });
    await expect(service.deviceIdentityReferencesValidate(versioned)).rejects.toThrow('configuration changed');
  });
});
