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

  it('discovers enabled counting bindings from an issued camera projection and refuses a changed issuance', async () => {
    const scope = { tenantId: 'tenant-a', registryId: 'registry-a' };
    const camera = { id: 'registry-a', cameraId: 'camera-a', agentId: 'agent-a', siteId: 'site-a', enabledAiRuleIntents: ['count_zone'] };
    const projection = { ...scope, cameraId: camera.cameraId, siteId: camera.siteId, calibrationVersion: 2,
      projectionSeq: 4, projectedAt: '2026-11-01T00:00:00.000Z',
      bindings: ['count-b', 'count-a', 'disabled'].map(id => ({
        ...scope, siteId: camera.siteId, calibrationVersion: 2, measurementBindingId: id,
        measurementKind: 'occupancy', intent: 'count_zone', enabled: id !== 'disabled',
      })) };
    const service: TopologyDomainService = Object.create(TopologyDomainService.prototype);
    Object.assign(service, {
      referenceValidation: { resolveMeasurementWorkCamera: jest.fn().mockResolvedValue(camera) },
      drawingRevisions: { readProjection: jest.fn().mockResolvedValue({ data: projection }) },
    });
    const readIssuedProjection = jest.fn().mockResolvedValue({ ...projection, projectedAt: '2026-10-31T00:00:00.000Z' });
    Object.assign(service, { measurementOutput: { readIssuedProjection } });
    const request = { ...envelope, body: { measurementWorkDiscovery: scope } };
    await expect(service.deviceIdentityReferencesValidate(request)).resolves.toMatchObject({
      measurementBindingIds: ['count-a', 'count-b'], countingBindingIds: ['count-a', 'count-b'] });
    camera.enabledAiRuleIntents = [];
    await expect(service.deviceIdentityReferencesValidate(request)).resolves.toMatchObject({ countingBindingIds: [] });
    readIssuedProjection.mockResolvedValueOnce({ ...projection, bindings: projection.bindings.slice(1) });
    await expect(service.deviceIdentityReferencesValidate(request)).rejects.toThrow('configuration changed');
  });
});
