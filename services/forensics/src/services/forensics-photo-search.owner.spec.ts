jest.mock('../domains/internal-service-jwt', () => ({ requireInternalServiceJwt: jest.fn(async () => ({
  tenantId: 'tenant-a', requestedBy: { sub: 'user-a', principalType: 'user' },
})) }));
import { ForensicsDomainService } from '../domains/forensics/forensics.service';

describe('photo recording search start', () => {
  const deployment = process.env.AI_SERVICE_DEPLOYMENT_MODE, inbox = process.env.FORENSICS_AI_INBOX_ENABLED, target = process.env.FORENSICS_DISPATCH_TARGET;
  beforeEach(() => { process.env.AI_SERVICE_DEPLOYMENT_MODE = 'cloud'; process.env.FORENSICS_AI_INBOX_ENABLED = 'true'; process.env.FORENSICS_DISPATCH_TARGET = 'ai_inbox'; });
  afterEach(() => {
    for (const [key, value] of Object.entries({ AI_SERVICE_DEPLOYMENT_MODE: deployment, FORENSICS_AI_INBOX_ENABLED: inbox, FORENSICS_DISPATCH_TARGET: target }))
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
  });
  const input = { tenantId: 'tenant-a', body: { request: { photoSubjectRef: 'subject-a', source: { type: 'recording', recordingId: 'recording-a' } } } };
  it('fails closed without a configured capability owner', async () => {
    const outbox = { persistSearchAndDispatches: jest.fn() };
    const service = new ForensicsDomainService({} as never, {} as never, outbox as never, {} as never, {} as never);
    await expect(service.startSearch(input)).rejects.toThrow('capability is unavailable');
    expect(outbox.persistSearchAndDispatches).not.toHaveBeenCalled();
  });
  it('commits a photo-subject task and existing outbox request without a Watchlist person', async () => {
    const now = Date.now(), recording = { tenantId: 'tenant-a', id: 'recording-a', cameraId: 'camera-a', siteId: 'site-a',
      hasMedia: true, vaultKey: 'vault-a', tStart: now - 60000, tEnd: now - 1000 };
    const subject = { request: { tenantId: 'tenant-a', subjectRef: 'subject-a', cameraId: 'camera-a' },
      receipt: { version: 'generation-a' }, verifiedSha256: `sha256:${'a'.repeat(64)}`,
      authority: { policyRevision: '1', retentionUntil: now + 120000, authorizationValidUntil: now + 120000 } };
    const outbox = { persistSearchAndDispatches: jest.fn(async (search: any, _requests: any) => search) };
    const facade = { project: jest.fn(() => ({ items: [] })), recordPolicyAudit: jest.fn(), publishSearch: jest.fn(async () => undefined) };
    const config = { readCurrentPhotoCapability: jest.fn(async () => ({ revision: 1, recipeRef: 'recipe-a', providerRef: 'provider-a', modelRef: 'model-a', photoMaxRuntimeMs: 30000 })) };
    const assignment = { tenantId: 'tenant-a', serviceClientId: 'client-a', connectorAgentId: 'agent-a', associationVersion: 1 };
    const service = new ForensicsDomainService({ createSearchId: () => 'search-a', canRetrySearch: async () => false } as never, {} as never, outbox as never, facade as never, {} as never,
      config as never, { resolveRequestAssignment: jest.fn(async () => assignment) } as never, undefined,
      { send: jest.fn(async () => ({ data: recording })) } as never, undefined, { authorizeSearch: jest.fn(async () => subject) } as never);
    await service.startSearch(input);
    const [search, dispatches] = outbox.persistSearchAndDispatches.mock.calls[0];
    expect(search.people).toEqual([]); expect(search.tasks[0]).toMatchObject({ subjectRef: 'subject-a' });
    expect(search.tasks[0]).not.toHaveProperty('personId');
    expect(dispatches[0]).toMatchObject({ subjectKind: 'photo', subjectRef: 'subject-a', target: 'ai_inbox',
      aiRequest: { capability: 'forensics.photo_subject_search.v1', costBudget: { maxRuntimeMs: 30000 } } });
  });
});
