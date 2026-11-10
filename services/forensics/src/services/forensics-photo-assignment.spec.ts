import { ForensicsAiExecutionConfigService } from './forensics-ai-execution-config.service';

describe('photo subject assignment opt-in', () => {
  const mode = process.env.AI_SERVICE_DEPLOYMENT_MODE;
  const enabled = process.env.FORENSICS_AI_INBOX_ENABLED;
  beforeEach(() => { process.env.AI_SERVICE_DEPLOYMENT_MODE = 'cloud'; process.env.FORENSICS_AI_INBOX_ENABLED = 'true'; });
  afterEach(() => {
    if (mode === undefined) delete process.env.AI_SERVICE_DEPLOYMENT_MODE; else process.env.AI_SERVICE_DEPLOYMENT_MODE = mode;
    if (enabled === undefined) delete process.env.FORENSICS_AI_INBOX_ENABLED; else process.env.FORENSICS_AI_INBOX_ENABLED = enabled;
  });
  const request = { tenantId: 'tenant-a', serviceClientId: 'worker-a',
    requestedCapabilityVersions: { 'forensics.photo_subject_search.v1': '1' }, kinds: ['read_investigation'] };
  function service(photoSubjectEnabled: boolean) {
    const owner = new ForensicsAiExecutionConfigService({} as never, {} as never);
    jest.spyOn(owner, 'getCurrent').mockResolvedValue({ tenantId: 'tenant-a', serviceClientId: 'worker-a', revision: 1,
      state: 'active', mode: 'mock', recipeRef: 'recipe-1', providerRef: 'provider-1', modelRef: 'model-1',
      photoSubjectEnabled, photoMaxRuntimeMs: 30000, updatedAt: '2026-11-10T00:00:00.000Z', updatedBy: 'admin-a', liveReady: false });
    return owner;
  }
  it('denies photo capability without explicit configuration', async () => {
    await expect(service(false).validateAssignmentProfile(request)).rejects.toThrow('not configured');
  });
  it('permits only the explicitly requested photo capability after opt-in', async () => {
    await expect(service(true).validateAssignmentProfile(request)).resolves.toMatchObject({
      capabilityVersions: { 'forensics.photo_subject_search.v1': '1' },
      capabilityLimits: { 'forensics.photo_subject_search.v1': 1 },
    });
  });
  it('fails closed when the pinned photo configuration is no longer current', async () => {
    await expect(service(true).readCurrentPhotoCapability('tenant-a', 'worker-a', '2')).rejects.toThrow('unavailable');
    await expect(service(true).readCurrentPhotoCapability('tenant-a', 'worker-a', '1')).resolves.toMatchObject({ revision: 1 });
  });
});
