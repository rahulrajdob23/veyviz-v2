import { AiInboxService } from './ai-inbox.service';
import type {
  AiClaimedJob,
  AiInboxAuthority,
  AiInboxGrant,
  AiInboxRequest,
} from './ai-inbox.types';

const identity = {
  kind: 'service_client' as const,
  tenantId: 'tenant-1',
  serviceClientId: 'worker-1',
  installationRef: 'install-1',
  sessionEpoch: 1,
};
const request: AiInboxRequest = {
  schemaVersion: 'veyviz.ai-job.v1.target',
  requestId: 'request-1',
  kind: 'read_investigation',
  binding: {
    tenantId: identity.tenantId,
    connectorAgentId: 'agent-1',
    serviceClientId: identity.serviceClientId,
    associationVersion: 1,
    jobId: 'task-1',
    cameraRef: 'camera-1',
    scopeRef: 'site-1',
    scopeKind: 'site',
    subjectRef: 'person-1',
    sourceEpoch: 'source-1',
    configurationRevision: 'config-1',
    recipeVersion: 'recipe-1',
    providerVersion: 'provider-1',
    modelGeneration: 'model-1',
  },
  capability: 'forensics.face_search.v1',
  requestedInterval: {
    from: '2026-09-11T08:00:00Z',
    to: '2026-09-11T08:00:10Z',
  },
  createdAt: '2026-09-11T08:00:00Z',
  deadlineAt: '2026-09-11T09:00:00Z',
  priority: 1,
  costBudget: { maxRuntimeMs: 30000 },
  requester: { owner: 'forensics', referenceId: 'search-1', generation: 1 },
};
const grant: AiInboxGrant = {
  association: {
    tenantId: identity.tenantId,
    connectorAgentId: request.binding.connectorAgentId,
    serviceClientId: identity.serviceClientId,
    associationVersion: 1,
    enabled: true,
  },
  installationRef: identity.installationRef,
  sessionEpoch: identity.sessionEpoch,
  capabilities: { [request.capability]: 1 },
  cameraRefs: [request.binding.cameraRef],
  scopeRefs: [request.binding.scopeRef],
  kinds: ['read_investigation'],
};
const input = {
  schemaVersion: 'veyviz.forensics.face-search-input.v1' as const,
  source: {
    type: 'registered_recording' as const,
    recordingId: 'recording-1',
    cameraRef: request.binding.cameraRef,
    scopeRef: request.binding.scopeRef,
    scopeKind: request.binding.scopeKind!,
    url: 'https://media.example.test/recording.mp4?token=temporary',
    interval: request.requestedInterval,
  },
  subject: {
    personRef: request.binding.subjectRef!,
    faceUrl: 'https://media.example.test/face.jpg',
    minimumConfidence: 0.8,
  },
};
const job: AiClaimedJob = {
  schemaVersion: 'veyviz.ai-job.v1.target',
  jobId: request.binding.jobId,
  kind: request.kind,
  binding: request.binding,
  capability: request.capability,
  requestedInterval: request.requestedInterval,
  deadlineAt: request.deadlineAt,
  costBudget: request.costBudget,
  lease: {
    leaseToken: 'lease-1',
    leaseEpoch: 1,
    installationRef: identity.installationRef,
    sessionEpoch: identity.sessionEpoch,
    leaseUntil: '2026-09-11T08:01:00Z',
  },
};

function makeService(getClaimInput?: AiInboxAuthority['getClaimInput']) {
  const authority: Partial<AiInboxAuthority> = {
    resolveWorker: jest.fn(async () => grant),
  };
  if (getClaimInput) authority.getClaimInput = getClaimInput;
  const store = {
    claim: jest.fn(async () => [structuredClone(job)]),
    getRequest: jest.fn(async () => request),
  };
  return new AiInboxService(
    store as never,
    authority as AiInboxAuthority,
    { publish: jest.fn() },
    { enabled: true, leaseMs: 30_000, noticeTtlMs: 60_000, maxNoticeAttempts: 3 },
  );
}

describe('AI inbox claim source input', () => {
  const claimRequest = {
    waitSeconds: 0,
    maxJobs: 1,
    availableSlots: { [request.capability]: 1 },
    installationRef: identity.installationRef,
    sessionEpoch: identity.sessionEpoch,
  };

  it('enriches face-search work only with owner-authorized input matching the queued binding', async () => {
    const getClaimInput = jest.fn(async () => input);
    const service = makeService(getClaimInput);
    await expect(service.claim(identity, claimRequest)).resolves.toMatchObject({
      jobs: [{ jobId: request.binding.jobId, input }],
    });
    expect(getClaimInput).toHaveBeenCalledWith(request);
  });

  it('fails closed when source input is unavailable or mismatched', async () => {
    await expect(makeService().claim(identity, claimRequest)).rejects.toThrow(/input owner/);
    await expect(
      makeService(jest.fn(async () => undefined)).claim(identity, claimRequest),
    ).rejects.toThrow(/input is unavailable/);
    await expect(
      makeService(
        jest.fn(async () => ({
          ...input,
          source: { ...input.source, scopeRef: 'other-site' },
        })),
      ).claim(identity, claimRequest),
    ).rejects.toThrow(/does not match the committed request/);
  });
});
