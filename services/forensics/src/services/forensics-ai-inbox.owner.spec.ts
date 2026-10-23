import {
  ForensicsAiInboxOwner,
  forensicsFaceSearchSourceEpoch,
  FORENSICS_FACE_SEARCH_CAPABILITY,
} from './forensics-ai-inbox.owner';
import type { AiInboxRequest, AiInboxResult } from '@veyviz/contracts';
import type { ForensicsSearchRecord } from './forensics.types';

const tenantId = 'tenant-face-search';
const searchId = 'search-face-search';
const taskId = 'task-face-search';
const from = '2026-09-11T08:00:00.000Z';
const to = '2026-09-11T08:00:10.000Z';
const source = {
  type: 'recording' as const,
  recordingId: 'recording-1',
  cameraId: 'camera-1',
  zoneId: 'zone-1',
  siteId: 'site-1',
  url: 'https://recordings.example.test/signed?token=internal-only',
};
const recording = {
  id: source.recordingId,
  tenantId,
  cameraId: source.cameraId,
  zoneId: source.zoneId,
  siteId: source.siteId,
  tStart: Date.parse(from),
  tEnd: Date.parse(to),
  vaultKey: `${tenantId}/recordings/recording-1.mp4`,
  sizeBytes: 100,
  hasMedia: true,
};
const sourceEpoch = forensicsFaceSearchSourceEpoch(recording, 'face-attachment-1');

const request: AiInboxRequest = {
  schemaVersion: 'veyviz.ai-job.v1.target',
  requestId: 'request-face-search',
  kind: 'read_investigation',
  binding: {
    tenantId,
    connectorAgentId: 'agent-1',
    serviceClientId: 'ai-client-1',
    associationVersion: 1,
    jobId: taskId,
    cameraRef: source.cameraId,
    scopeRef: source.siteId,
    scopeKind: 'site',
    subjectRef: 'person-1',
    sourceEpoch,
    configurationRevision: 'config-1',
    recipeVersion: 'face-search-v1',
    providerVersion: 'provider-1',
    modelGeneration: 'model-1',
  },
  capability: FORENSICS_FACE_SEARCH_CAPABILITY,
  requestedInterval: { from, to },
  createdAt: from,
  deadlineAt: '2026-09-11T09:00:00.000Z',
  priority: 1,
  costBudget: { maxRuntimeMs: 60000 },
  requester: { owner: 'forensics', referenceId: searchId, generation: 1 },
};

const search = (): ForensicsSearchRecord => ({
  id: searchId,
  tenantId,
  status: 'queued',
  createdAt: from,
  updatedAt: from,
  source,
  requestedBy: { sub: 'operator-1', principalType: 'user' },
  people: [
    {
      personId: 'person-1',
      personName: 'Person One',
      faceUrl: 'https://watchlist.example.test/face.jpg',
      similarityThreshold: 0.8,
      faceReferences: [
        {
          attachmentId: 'face-attachment-1',
          faceUrl: 'https://watchlist.example.test/face.jpg',
        },
      ],
    },
  ],
  tasks: [
    {
      taskId,
      personId: 'person-1',
      personName: 'Person One',
      status: 'queued',
      internalStatus: 'dispatch_pending',
      submittedAt: from,
      updatedAt: from,
      results: [],
    },
  ],
  results: [],
  errors: [],
});

function result(
  facts: unknown = { schemaVersion: 'veyviz.forensics.face-search-result.v1', matches: [] },
  boundaryPatch: Record<string, unknown> = {},
): AiInboxResult {
  return {
    boundary: {
      schemaVersion: 'veyviz.ai-job-result-boundary.v1.target',
      resultId: 'result-1',
      binding: request.binding,
      lease: {
        leaseToken: 'lease-token',
        leaseEpoch: 1,
        installationRef: 'install-1',
        sessionEpoch: 1,
      },
      status: 'completed',
      observedInterval: { from, to },
      completeThrough: to,
      coverageState: 'complete',
      evidenceRefs: [],
      ...boundaryPatch,
    },
    facts: facts as never,
  };
}

describe('Forensics AI inbox owner', () => {
  const makeOwner = (
    currentSearch = search(),
    currentRecording = recording,
    currentFaceAttachments = [
      { id: 'face-attachment-1', url: 'https://watchlist.example.test/face.jpg' },
    ],
    signedUrl = 'https://recordings.example.test/fresh.mp4?token=short-lived',
  ) => {
    const store = {
      getSearch: jest.fn(async (tenant: string, id: string) =>
        tenant === tenantId && id === searchId ? structuredClone(currentSearch) : null,
      ),
      getSearchForUpdateTx: jest.fn(async () => structuredClone(currentSearch)),
      saveSearchTx: jest.fn(async (_client: unknown, saved: ForensicsSearchRecord) => {
        Object.assign(currentSearch, structuredClone(saved));
      }),
    };
    const dependencies = {
      send: jest.fn(async (command: string) => {
        if (command === 'iam.allowed_cameras.resolve') return { data: [source.cameraId] };
        if (command === 'watchlist.get')
          return { data: { attachments: structuredClone(currentFaceAttachments) } };
        if (command === 'recordings.get') return { data: structuredClone(currentRecording) };
        if (command === 'recordings.signed_url') return { signedUrl };
        throw new Error(`unexpected owner command ${command}`);
      }),
    };
    return {
      owner: new ForensicsAiInboxOwner(store as never, dependencies as never),
      store,
      dependencies,
      currentSearch,
    };
  };

  it('refuses cancelled result application under the owner search lock', async () => {
    const cancelled = search();
    cancelled.tasks[0].internalStatus = 'cancelled';
    cancelled.tasks[0].status = 'error';
    const { owner, store } = makeOwner(cancelled);
    await expect(owner.apply(request, result(), {} as never)).rejects.toThrow('Forensics task is cancelled');
    expect(store.getSearchForUpdateTx).toHaveBeenCalled();
    expect(store.saveSearchTx).not.toHaveBeenCalled();
    expect(cancelled.results).toEqual([]);
  });

  it('refuses the committed recording exclusive end inside locked AI application and accepts the exact start', async () => {
    const job = search(); job.source = { ...source, recordingInterval: { from, to, basis: 'recordings_owner' } };
    const { owner, store } = makeOwner(job);
    const match = { id: 'boundary-match', personId: 'person-1', cameraId: 'camera-1', confidence: 0.95, capturedAt: to, evidenceRef: 'evidence-1' };
    const facts = { schemaVersion: 'veyviz.forensics.face-search-result.v1', matches: [match] };
    await expect(owner.apply(request, result(facts), {} as never)).rejects.toThrow('outside the committed recording interval');
    expect(store.saveSearchTx).not.toHaveBeenCalled(); expect(job.results).toEqual([]);
    await expect(owner.apply(request, result({ ...facts, matches: [{ ...match, capturedAt: from }] }), {} as never)).resolves.toBeUndefined();
    expect(job.results).toHaveLength(1);
  });

  it('authorizes only a committed task backed by a currently readable registered recording', async () => {
    const { owner, dependencies } = makeOwner();
    await expect(owner.assertCommittedSource(request)).resolves.toBeUndefined();
    expect(dependencies.send).toHaveBeenCalledWith(
      'recordings.get',
      expect.objectContaining({
        tenantId,
        id: source.recordingId,
        allowedCameraIds: [source.cameraId],
      }),
    );
    expect(dependencies.send).toHaveBeenCalledWith('watchlist.get', {
      tenantId,
      id: 'person-1',
    });

    const approvedUrl = search();
    approvedUrl.source = {
      type: 'approvedUrl',
      url: 'https://approved.example.test/video.mp4',
      cameraId: source.cameraId,
    };
    await expect(makeOwner(approvedUrl).owner.assertCommittedSource(request)).rejects.toThrow(
      /registered recording/i,
    );

    const changedRecording = { ...recording, vaultKey: `${tenantId}/recordings/replaced.mp4` };
    await expect(
      makeOwner(search(), changedRecording).owner.assertCommittedSource(request),
    ).rejects.toThrow(/changed after/i);
    await expect(
      makeOwner(search(), recording, [
        { id: 'new-face', url: 'https://watchlist.example.test/new.jpg' },
      ]).owner.assertCommittedSource(request),
    ).rejects.toThrow(/Watchlist face attachment changed/i);
    await expect(
      owner.assertCommittedSource({
        ...request,
        binding: { ...request.binding, scopeKind: 'zone' },
      }),
    ).rejects.toThrow(/does not match the committed Forensics task/i);
  });

  it('returns only freshly signed, owner-authorized recording and exact Watchlist media to a worker claim', async () => {
    const previousHosts = process.env.FORENSICS_ALLOWED_SOURCE_HOSTS;
    process.env.FORENSICS_ALLOWED_SOURCE_HOSTS = 'recordings.example.test,watchlist.example.test';
    try {
      const { owner, dependencies } = makeOwner();
      await expect(owner.getClaimInput(request)).resolves.toEqual({
        schemaVersion: 'veyviz.forensics.face-search-input.v1',
        source: {
          type: 'registered_recording',
          recordingId: source.recordingId,
          cameraRef: source.cameraId,
          scopeRef: source.siteId,
          scopeKind: 'site',
          url: 'https://recordings.example.test/fresh.mp4?token=short-lived',
          interval: request.requestedInterval,
        },
        subject: {
          personRef: 'person-1',
          faceUrl: 'https://watchlist.example.test/face.jpg',
          minimumConfidence: 0.8,
        },
      });
      expect(dependencies.send).toHaveBeenCalledWith('recordings.signed_url', {
        tenantId,
        id: source.recordingId,
        ttl: 300,
        allowedCameraIds: [source.cameraId],
      });
      expect(JSON.stringify(dependencies.send.mock.calls)).not.toContain('vaultKey');
    } finally {
      if (previousHosts === undefined) delete process.env.FORENSICS_ALLOWED_SOURCE_HOSTS;
      else process.env.FORENSICS_ALLOWED_SOURCE_HOSTS = previousHosts;
    }
  });

  it('fails closed when the immutable AI configuration reader is not installed', async () => {
    const { owner } = makeOwner();
    await expect(owner.assertCommittedConfiguration(request)).rejects.toThrow(
      /Forensics AI configuration owner is not configured/i,
    );
  });

  it('fails closed on unapproved recording URLs and changed Watchlist faces', async () => {
    const previousHosts = process.env.FORENSICS_ALLOWED_SOURCE_HOSTS;
    process.env.FORENSICS_ALLOWED_SOURCE_HOSTS = 'recordings.example.test,watchlist.example.test';
    try {
      await expect(
        makeOwner(
          search(),
          recording,
          undefined,
          'https://evil.example.test/clip.mp4',
        ).owner.getClaimInput(request),
      ).rejects.toThrow(/approved media hosts/i);
      await expect(
        makeOwner(search(), recording, [
          { id: 'face-attachment-1', url: 'https://watchlist.example.test/replaced.jpg' },
        ]).owner.getClaimInput(request),
      ).rejects.toThrow(/attachment changed/i);
    } finally {
      if (previousHosts === undefined) delete process.env.FORENSICS_ALLOWED_SOURCE_HOSTS;
      else process.env.FORENSICS_ALLOWED_SOURCE_HOSTS = previousHosts;
    }
  });

  it('accepts an empty complete result as a truthful no-match', async () => {
    const { owner } = makeOwner();
    await expect(owner.validate(request, result())).resolves.toBeUndefined();
  });

  it('accepts an unavailable result only with an explicit reason and no alleged evidence', async () => {
    const { owner } = makeOwner();
    await expect(
      owner.validate(
        request,
        result(
          { schemaVersion: 'veyviz.forensics.face-search-result.v1', matches: [] },
          {
            status: 'unavailable',
            coverageState: 'unavailable',
            unavailableReason: 'source_unavailable',
          },
        ),
      ),
    ).resolves.toBeUndefined();
    await expect(
      owner.validate(
        request,
        result(
          { schemaVersion: 'veyviz.forensics.face-search-result.v1', matches: [] },
          {
            status: 'unavailable',
            coverageState: 'unavailable',
            unavailableReason: 'source_unavailable',
            evidenceRefs: ['frame-1'],
          },
        ),
      ),
    ).rejects.toThrow(/cannot contain face matches/i);
  });

  it('requires strict, person/camera/time/evidence-bound facts and threshold compliance', async () => {
    const { owner } = makeOwner();
    const validMatch = {
      id: 'match-1',
      personId: 'person-1',
      cameraId: source.cameraId,
      capturedAt: '2026-09-11T08:00:05.000Z',
      confidence: 0.9,
      evidenceRef: 'frame-1',
    };
    await expect(
      owner.validate(
        request,
        result(
          { schemaVersion: 'veyviz.forensics.face-search-result.v1', matches: [validMatch] },
          { evidenceRefs: ['frame-1'] },
        ),
      ),
    ).resolves.toBeUndefined();

    for (const patch of [
      { personId: 'person-2' },
      { cameraId: 'camera-2' },
      { capturedAt: '2026-09-11T08:00:11.000Z' },
      { confidence: 0.79 },
      { evidenceRef: 'not-in-boundary' },
    ]) {
      await expect(
        owner.validate(
          request,
          result(
            {
              schemaVersion: 'veyviz.forensics.face-search-result.v1',
              matches: [{ ...validMatch, ...patch }],
            },
            { evidenceRefs: ['frame-1'] },
          ),
        ),
      ).rejects.toThrow();
    }
    await expect(
      owner.validate(
        request,
        result({
          schemaVersion: 'veyviz.forensics.face-search-result.v1',
          matches: [{ ...validMatch, frameUrl: 'https://external.example/frame.jpg' }],
        }),
      ),
    ).rejects.toThrow();
  });

  it('applies completed matches through the locked Forensics owner projection', async () => {
    const { owner, store, currentSearch } = makeOwner();
    const client = { query: jest.fn() };
    await owner.apply(
      request,
      result(
        {
          schemaVersion: 'veyviz.forensics.face-search-result.v1',
          matches: [
            {
              id: 'match-1',
              personId: 'person-1',
              cameraId: source.cameraId,
              capturedAt: '2026-09-11T08:00:05.000Z',
              confidence: 0.9,
              evidenceRef: 'frame-1',
            },
          ],
        },
        { evidenceRefs: ['frame-1'] },
      ),
      client as never,
    );

    expect(store.getSearchForUpdateTx).toHaveBeenCalledWith(client, tenantId, searchId);
    expect(store.saveSearchTx).toHaveBeenCalledWith(client, currentSearch);
    expect(currentSearch.tasks[0]).toMatchObject({ status: 'done', internalStatus: 'completed' });
    expect(currentSearch.results).toHaveLength(1);
    expect(currentSearch.results[0]).toMatchObject({
      id: 'match-1',
      personId: 'person-1',
      cameraId: 'camera-1',
      sourceSnapshot: { recordingId: source.recordingId, sourceType: 'recording' },
    });
    expect(JSON.stringify(currentSearch.results)).not.toContain('signed?token=');
  });

  it('records unavailable and partial results as errors rather than successful no-matches', async () => {
    const unavailable = makeOwner();
    await unavailable.owner.apply(
      request,
      result(
        { schemaVersion: 'veyviz.forensics.face-search-result.v1', matches: [] },
        {
          status: 'unavailable',
          coverageState: 'unavailable',
          unavailableReason: 'source_unavailable',
        },
      ),
      {} as never,
    );
    expect(unavailable.currentSearch.tasks[0]).toMatchObject({
      status: 'error',
      error: expect.any(String),
    });

    const partial = makeOwner();
    await partial.owner.apply(
      request,
      result(
        { schemaVersion: 'veyviz.forensics.face-search-result.v1', matches: [] },
        { coverageState: 'partial', completeThrough: '2026-09-11T08:00:05.000Z' },
      ),
      {} as never,
    );
    expect(partial.currentSearch.tasks[0]).toMatchObject({
      status: 'error',
      error: expect.any(String),
    });
  });
});
