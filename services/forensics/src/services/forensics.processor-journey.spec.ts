import { SignJWT } from 'jose';
import { ForensicsOwnerFacade } from '../domains/forensics/forensics-owner.facade';
import { ForensicsDomainService } from '../domains/forensics/forensics.service';
import { ForensicsDispatchWorker } from '../workers/forensics-dispatch.worker';
import { ForensicsProcessorAdapterService } from './processor-adapter.service';
import { AiInboxService } from './ai-inbox.service';
import type { AiInboxGrant, AiInboxRequest, AiWorkerIdentity } from '@veyviz/contracts';
import type { ForensicsSearchRecord } from './forensics.types';
import type { UpdateSearchOptions } from './forensics.store';
import type { ForensicsDispatchRequest } from '../orchestrator/forensics-outbox.store';
import {
  ForensicsAiFaceSearchConfigurationSchema,
  unconfiguredForensicsAiFaceSearchConfigurationReader,
} from '../domains/forensics/forensics.service';

const TENANT_ID = 'tenant-journey';
const TEST_SIGNING_KEY = 'synthetic-forensics-journey-signing-key';

type DispatchRequest = {
  target: 'processor';
  searchId: string;
  taskId: string;
  tenantId: string;
  source: ForensicsSearchRecord['source'];
  person: ForensicsSearchRecord['people'][number];
  callbackUrl: string;
};
type QueuedDispatch = {
  id: string;
  tenantId: string;
  searchId: string;
  taskId: string;
  personId: string;
  status: string;
  attemptCount: number;
  maxAttempts: number;
  createdAt: string;
  updatedAt: string;
  nextAttemptAt: number;
  request: DispatchRequest;
};

describe('Forensics processor journey', () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  afterEach(() => {
    process.env = { ...originalEnv };
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('dispatches only after persistence, authenticates callbacks, and reads final results', async () => {
    process.env = {
      ...originalEnv,
      FORENSICS_SERVICE_JWT_SECRETS: `journey=${TEST_SIGNING_KEY}`,
      FORENSICS_SERVICE_JWT_ACTIVE_KID: 'journey',
      FORENSICS_SERVICE_JWT_ISSUER: 'veyviz-api-gateway',
      FORENSICS_SERVICE_JWT_AUDIENCE: 'veyviz-forensics-service',
      FORENSICS_SERVICE_JWT_SUBJECT: 'api-gateway',
      FORENSICS_CALLBACK_CLIENT_IDS_BY_TENANT_JSON: JSON.stringify({
        [TENANT_ID]: 'processor-client',
      }),
      FORENSICS_ALLOWED_SOURCE_HOSTS: 'allowed.example.com',
      FORENSICS_ALLOWED_PROCESSOR_BASE_URLS: 'https://processor.example.com/api',
      FORENSICS_PROCESSOR_BASE_URL: 'https://processor.example.com/api',
      FORENSICS_PROCESSOR_CALLBACK_BASE_URL: 'https://hub.example.com',
      FORENSICS_PROCESSOR_TIMEOUT_MS: '1000',
      FORENSICS_PROCESSOR_RETRIES: '1',
      FORENSICS_DISPATCH_POLL_MS: '1000',
      FORENSICS_DISPATCH_BATCH_SIZE: '10',
      FORENSICS_TASK_TIMEOUT_MS: '60000',
      FORENSICS_ALLOW_LEGACY_PREHYDRATED_START: 'false',
      AI_SERVICE_DEPLOYMENT_MODE: 'cloud',
      NODE_ENV: 'test',
    };

    let currentSearch: ForensicsSearchRecord | undefined;
    let retryRecord: QueuedDispatch | undefined;
    let retryIsDue = false;
    const dueDispatches: QueuedDispatch[] = [];
    const timeline: string[] = [];
    const source = {
      type: 'approvedUrl' as const,
      url: 'https://allowed.example.com/video.mp4',
      cameraId: 'camera-1',
    };
    const person = {
      personId: 'person-1',
      personName: 'Person 1',
      faceUrl: 'https://allowed.example.com/face.jpg',
    };

    const store = {
      canRetrySearch: jest.fn(async () => false),
      createSearchId: jest.fn(() => 'search-journey'),
      getSearch: jest.fn(async (tenantId: string, id: string) =>
        tenantId === TENANT_ID && id === currentSearch?.id ? structuredClone(currentSearch) : null,
      ),
      findTimedOutTasks: jest.fn(async () => []),
      withTransaction: jest.fn(async <T>(handler: (client: never) => Promise<T>) =>
        handler({} as never),
      ),
      insertAuditEntryTx: jest.fn(async () => undefined),
      insertCallbackEventTx: jest.fn(async () => 'unused'),
      updateSearch: jest.fn(
        async (
          tenantId: string,
          id: string,
          mutator: (record: ForensicsSearchRecord) => ForensicsSearchRecord | null | undefined,
          _options?: UpdateSearchOptions,
        ) => {
          if (tenantId !== TENANT_ID || id !== currentSearch?.id || !currentSearch) return null;
          currentSearch = mutator(structuredClone(currentSearch)) ?? currentSearch;
          return structuredClone(currentSearch);
        },
      ),
    };

    const outbox = {
      isDispatchCurrent: jest.fn(async () => true),
      persistSearchAndDispatches: jest.fn(
        async (search: ForensicsSearchRecord, requests: DispatchRequest[]) => {
          timeline.push('persist');
          currentSearch = structuredClone(search);
          dueDispatches.push(
            ...requests.map((request, index) => ({
              id: `dispatch-${index + 1}`,
              tenantId: request.tenantId,
              searchId: request.searchId,
              taskId: request.taskId,
              personId: request.person.personId,
              status: 'pending',
              attemptCount: 1,
              maxAttempts: 3,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
              nextAttemptAt: Date.now(),
              request,
            })),
          );
          return structuredClone(currentSearch);
        },
      ),
      claimDueDispatches: jest.fn(async (limit: number) => {
        if (retryIsDue && retryRecord) {
          dueDispatches.push(retryRecord);
          retryRecord = undefined;
          retryIsDue = false;
        }
        return dueDispatches.splice(0, limit).map((record) => ({
          ...record,
          status: 'processing',
        }));
      }),
      markAccepted: jest.fn(async () => {
        timeline.push('accepted');
      }),
      markRetry: jest.fn(async (record: QueuedDispatch) => {
        timeline.push('retry');
        retryRecord = { ...record, status: 'pending', attemptCount: record.attemptCount + 1 };
      }),
      markDead: jest.fn(),
    };

    const facade = Object.create(ForensicsOwnerFacade.prototype) as ForensicsOwnerFacade;
    const ownerSend = jest.fn(async (command: string, payload: Record<string, unknown>) => {
      if (command === 'iam.allowed_cameras.resolve') return { data: ['camera-1'] };
      if (command === 'watchlist.get') {
        return {
          data: {
            id: payload.id,
            name: person.personName,
            attachments: [{ id: 'face-ref-1', url: person.faceUrl }],
          },
        };
      }
      throw new Error(`unexpected owner command ${command}`);
    });
    (facade as unknown as { send: typeof ownerSend }).send = ownerSend;
    Object.assign(facade, {
      recordPolicyAudit: jest.fn(async () => undefined),
      publishSearch: jest.fn(async () => undefined),
    });
    const processor = new ForensicsProcessorAdapterService();
    const fetchResponses = [
      new Response(JSON.stringify({ job_id: 'processor-job-1' }), {
        status: 202,
        headers: { 'content-type': 'application/json' },
      }),
    ];
    global.fetch = jest.fn(async () => {
      timeline.push('submit');
      const response = fetchResponses.shift();
      if (!response) throw new Error('unexpected processor submission');
      return response;
    }) as typeof fetch;

    const service = new ForensicsDomainService(
      store as never,
      processor,
      outbox as never,
      facade as never,
      { purgeTenant: jest.fn() } as never,
      {} as never,
    );
    const worker = new ForensicsDispatchWorker(
      outbox as never,
      {
        resolveProcessorEndpointUrl: jest.fn(
          async () => 'https://processor.example.com/api/forensics/searches',
        ),
      } as never,
      processor,
      store as never,
    );
    const token = (purpose: string, sub: string, principalType: 'user' | 'client') =>
      new SignJWT({
        tokenUse: 'internal_service',
        tenantId: TENANT_ID,
        purpose,
        requestedBy: { sub, principalType },
      })
        .setProtectedHeader({ alg: 'HS256', kid: 'journey' })
        .setIssuer('veyviz-api-gateway')
        .setAudience('veyviz-forensics-service')
        .setSubject('api-gateway')
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(new TextEncoder().encode(TEST_SIGNING_KEY));

    const startToken = await token('forensics.searches.start', 'operator-user', 'user');
    const started = await service.startSearch({
      tenantId: TENANT_ID,
      internalToken: startToken,
      body: {
        request: { personIds: [person.personId], source },
        requestedBy: { sub: 'operator-user', principalType: 'user' },
      },
    });

    expect(ownerSend).toHaveBeenCalledWith(
      'iam.allowed_cameras.resolve',
      expect.objectContaining({ tenantId: TENANT_ID }),
    );
    expect(ownerSend).toHaveBeenCalledWith(
      'watchlist.get',
      expect.objectContaining({ tenantId: TENANT_ID, id: person.personId }),
    );
    expect(started.data.tasks[0]?.internalStatus).toBe('dispatch_pending');
    expect(outbox.persistSearchAndDispatches).toHaveBeenCalledTimes(1);
    expect(global.fetch).not.toHaveBeenCalled();
    expect(timeline).toEqual(['persist']);

    await worker.drainOnce();
    expect(outbox.markRetry).not.toHaveBeenCalled();
    expect(outbox.markAccepted).toHaveBeenCalledTimes(1);
    expect(currentSearch?.tasks[0]?.internalStatus).toBe('submitted');
    expect(currentSearch?.tasks[0]?.processorJobId).toBe('processor-job-1');
    expect(timeline).toEqual(['persist', 'submit', 'accepted']);
    expect(global.fetch).toHaveBeenLastCalledWith(
      'https://processor.example.com/api/forensics/searches',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'x-veyviz-tenant-id': TENANT_ID }),
      }),
    );
    const lastRequest = (global.fetch as jest.Mock).mock.calls.at(-1)?.[1] as RequestInit;
    const externalPayload = JSON.parse(String(lastRequest.body)) as Record<string, unknown>;
    expect(externalPayload).not.toHaveProperty('target');
    expect(externalPayload).toEqual(
      expect.objectContaining({
        searchId: 'search-journey',
        taskId: started.data.tasks[0]?.taskId,
        tenantId: TENANT_ID,
        callbackUrl: 'https://hub.example.com/ingest-api/api/forensics/callbacks/search-results',
      }),
    );

    const searchId = started.data.id as string;
    const taskId = started.data.tasks[0]?.taskId as string;
    const partial = {
      searchId: started.data.id,
      taskId,
      status: 'running',
      results: [
        {
          id: 'match-1',
          personId: person.personId,
          personName: person.personName,
          cameraId: 'camera-1',
          frameUrl: 'https://allowed.example.com/frame-1.jpg',
        },
      ],
    };
    const callbackToken = await token('forensics.callbacks.ingest', 'processor-client', 'client');
    await expect(
      service.ingestCallback({
        tenantId: TENANT_ID,
        internalToken: 'unsigned',
        body: partial,
      }),
    ).rejects.toThrow(/invalid internal token/i);
    expect(currentSearch?.results).toHaveLength(0);

    await service.ingestCallback({
      tenantId: TENANT_ID,
      internalToken: callbackToken,
      body: partial,
    });
    await service.ingestCallback({
      tenantId: TENANT_ID,
      internalToken: callbackToken,
      body: partial,
    });
    expect(currentSearch?.tasks[0]?.status).toBe('running');
    expect(currentSearch?.results).toHaveLength(1);
    expect(currentSearch?.tasks[0]?.callbackHistory?.total).toBe(1);

    await service.ingestCallback({
      tenantId: TENANT_ID,
      internalToken: callbackToken,
      body: {
        searchId: started.data.id,
        taskId,
        status: 'done',
        results: [
          {
            id: 'match-2',
            personId: person.personId,
            personName: person.personName,
            cameraId: 'camera-1',
            frameUrl: 'https://allowed.example.com/frame-2.jpg',
          },
        ],
      },
    });

    const readToken = await token('forensics.searches.get', 'operator-user', 'user');
    const readback = await service.getSearch({
      tenantId: TENANT_ID,
      internalToken: readToken,
      id: searchId,
    });
    expect(store.getSearch).toHaveBeenLastCalledWith(TENANT_ID, searchId);
    const readbackData = readback.data as unknown as {
      tasks: Array<{ status?: string }>;
      items: Array<{ id: string }>;
      callbackHistory?: { total?: number };
    };
    expect(readbackData.tasks[0]?.status).toBe('done');
    expect(readbackData.items.map((result) => result.id)).toEqual(['match-1', 'match-2']);
    expect(readbackData.callbackHistory?.total).toBe(2);
  });

  it.each(['legacy', 'mqtt'] as const)('routes a %s AI target through retry-safe submit, claim, and result owner methods', async (mode) => {
    process.env = {
      ...originalEnv,
      FORENSICS_SERVICE_JWT_SECRETS: `journey=${TEST_SIGNING_KEY}`,
      FORENSICS_SERVICE_JWT_ACTIVE_KID: 'journey',
      FORENSICS_SERVICE_JWT_ISSUER: 'veyviz-api-gateway',
      FORENSICS_SERVICE_JWT_AUDIENCE: 'veyviz-forensics-service',
      FORENSICS_SERVICE_JWT_SUBJECT: 'api-gateway',
      FORENSICS_ALLOWED_SOURCE_HOSTS: 'allowed.example.com',
      FORENSICS_PROCESSOR_ENABLED: 'false',
      FORENSICS_DISPATCH_TARGET: mode === 'mqtt' ? 'processor' : 'ai_inbox',
      FORENSICS_AI_INBOX_ENABLED: 'true',
      AI_SERVICE_DEPLOYMENT_MODE: 'cloud',
      FORENSICS_DISPATCH_BATCH_SIZE: '10',
      NODE_ENV: 'test',
    };

    const faceUrl = 'https://allowed.example.com/face.jpg';
    const preparedStart = {
      source: {
        type: 'recording' as const,
        recordingId: 'recording-ai-1',
        cameraId: 'camera-ai-1',
        zoneId: 'zone-ai-1',
        siteId: 'site-ai-1',
        url: 'https://allowed.example.com/recording.mp4?token=source',
      },
      people: [
        {
          personId: 'person-ai-1',
          personName: 'Controlled Person',
          faceUrl,
          faceReferences: [{ attachmentId: 'face-attachment-ai-1', faceUrl }],
        },
      ],
      requestedBy: { sub: 'operator-ai', principalType: 'user' as const },
    };
    const faceConfiguration = ForensicsAiFaceSearchConfigurationSchema.parse({
      tenantId: TENANT_ID,
      recordingId: 'recording-ai-1',
      cameraRef: 'camera-ai-1',
      scopeKind: 'site',
      scopeRef: 'site-ai-1',
      subjectRef: 'person-ai-1',
      sourceEpoch: 'source-epoch-ai-1',
      configurationRevision: 'config-ai-1',
      recipeVersion: 'recipe-ai-1',
      providerVersion: 'provider-ai-1',
      modelGeneration: 'model-ai-1',
      serviceClientId: 'ai-client-1',
      executionMode: 'mock',
      requestedInterval: {
        from: new Date(Date.now() - 20_000).toISOString(),
        to: new Date(Date.now() - 10_000).toISOString(),
      },
    });

    let currentSearch: ForensicsSearchRecord | undefined;
    let dispatchRequest: ForensicsDispatchRequest | undefined;
    const due: Array<Record<string, unknown>> = [];
    const store = {
      canRetrySearch: jest.fn(async () => false),
      createSearchId: jest.fn(() => 'search-ai-journey'),
      getSearch: jest.fn(async (tenantId: string, id: string) =>
        tenantId === TENANT_ID && id === currentSearch?.id ? structuredClone(currentSearch) : null,
      ),
      findTimedOutTasks: jest.fn(async () => []),
      withTransaction: jest.fn(async <T>(handler: (client: never) => Promise<T>) =>
        handler({} as never),
      ),
      insertAuditEntryTx: jest.fn(async () => undefined),
      insertCallbackEventTx: jest.fn(async () => 'unused'),
      updateSearch: jest.fn(
        async (
          tenantId: string,
          id: string,
          mutator: (record: ForensicsSearchRecord) => ForensicsSearchRecord | null | undefined,
          _options?: UpdateSearchOptions,
        ) => {
          if (tenantId !== TENANT_ID || id !== currentSearch?.id || !currentSearch) return null;
          currentSearch = mutator(structuredClone(currentSearch)) ?? currentSearch;
          return structuredClone(currentSearch);
        },
      ),
    };
    const outbox = {
      isDispatchCurrent: jest.fn(async () => true),
      persistSearchAndDispatches: jest.fn(
        async (search: ForensicsSearchRecord, requests: Array<Record<string, unknown>>) => {
          currentSearch = structuredClone(search);
          const request = requests[0];
          if (!request) throw new Error('expected an AI outbox request');
          dispatchRequest = request as unknown as ForensicsDispatchRequest;
          const base = {
            id: 'dispatch-ai-1',
            tenantId: TENANT_ID,
            searchId: search.id,
            taskId: search.tasks[0]!.taskId,
            personId: search.people[0]!.personId,
            status: 'processing',
            maxAttempts: 3,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            nextAttemptAt: Date.now(),
            request,
          };
          due.push({ ...base, attemptCount: 1 });
          return structuredClone(search);
        },
      ),
      claimDueDispatches: jest.fn(async () => {
        const claim = due.shift();
        return claim ? [claim] : [];
      }),
      markAccepted: jest.fn().mockRejectedValueOnce(new Error('simulated acknowledgement loss')),
      markRetry: jest.fn(),
      markDead: jest.fn(),
    };

    const facade = Object.create(ForensicsOwnerFacade.prototype) as ForensicsOwnerFacade;
    Object.assign(facade, {
      hydrateStart: jest.fn(async () => preparedStart),
      recordPolicyAudit: jest.fn(async () => undefined),
      publishSearch: jest.fn(async () => undefined),
    });
    const assignment = {
      tenantId: TENANT_ID,
      serviceClientId: 'ai-client-1',
      connectorAgentId: 'ai-agent-1',
      associationVersion: 3,
    };
    const service = new ForensicsDomainService(
      store as never,
      new ForensicsProcessorAdapterService(),
      outbox as never,
      facade,
      { purgeTenant: jest.fn() } as never,
      {} as never,
      {
        resolveRequestAssignment: jest.fn(async () => ({
          ...assignment,
          ...(mode === 'mqtt' ? {
            aiDelivery: { mode: 'mqtt', enabled: { topology: false, watchlist: false, forensics: true } },
            aiDeliveryVersion: 4,
          } : {}),
        })),
      } as never,
      {
        readCommitted: jest.fn(async () => faceConfiguration),
        readRevision: jest.fn(async () => faceConfiguration),
      },
    );
    const startToken = await new SignJWT({
      tokenUse: 'internal_service',
      tenantId: TENANT_ID,
      purpose: 'forensics.searches.start',
      requestedBy: preparedStart.requestedBy,
    })
      .setProtectedHeader({ alg: 'HS256', kid: 'journey' })
      .setIssuer('veyviz-api-gateway')
      .setAudience('veyviz-forensics-service')
      .setSubject('api-gateway')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode(TEST_SIGNING_KEY));

    await service.startSearch({
      tenantId: TENANT_ID,
      internalToken: startToken,
      body: {
        request: {
          personIds: ['person-ai-1'],
          source: { type: 'recording', recordingId: 'recording-ai-1' },
        },
        requestedBy: preparedStart.requestedBy,
      },
    });

    if (dispatchRequest?.target !== 'ai_inbox') {
      throw new Error('expected a single explicit AI Inbox dispatch target');
    }
    expect(dispatchRequest.delivery).toEqual(mode === 'mqtt'
      ? { clientId: assignment.serviceClientId, version: 4, associationVersion: 3 } : undefined);
    const request = dispatchRequest.aiRequest;
    expect(request.requestId).toBe(`forensics-${request.binding.jobId}`);
    expect(request.binding).toEqual(
      expect.objectContaining({
        tenantId: TENANT_ID,
        serviceClientId: assignment.serviceClientId,
        connectorAgentId: assignment.connectorAgentId,
        associationVersion: assignment.associationVersion,
        cameraRef: 'camera-ai-1',
        scopeKind: 'site',
        scopeRef: 'site-ai-1',
        subjectRef: 'person-ai-1',
        sourceEpoch: faceConfiguration.sourceEpoch,
      }),
    );
    expect(request.binding.configurationRevision).toBe('config-ai-1');
    expect(outbox.persistSearchAndDispatches).toHaveBeenCalledTimes(1);

    const savedRequests = new Map<string, AiInboxRequest>();
    const lease = {
      leaseToken: 'ai-worker-lease-1',
      leaseEpoch: 1,
      installationRef: 'ai-install-1',
      sessionEpoch: 4,
    };
    const identity: AiWorkerIdentity = {
      kind: 'service_client',
      tenantId: TENANT_ID,
      serviceClientId: assignment.serviceClientId,
      installationRef: lease.installationRef,
      sessionEpoch: lease.sessionEpoch,
    };
    const grant: AiInboxGrant = {
      association: { ...assignment, enabled: true },
      installationRef: lease.installationRef,
      sessionEpoch: lease.sessionEpoch,
      capabilities: { 'forensics.face_search.v1': 1 },
      cameraRefs: ['camera-ai-1'],
      scopeRefs: ['site-ai-1'],
      kinds: ['read_investigation'],
    };
    const authority = {
      resolveWorker: jest.fn(async () => grant),
      authorizeSourceRequest: jest.fn(async () => grant),
      getClaimInput: jest.fn(async (saved: AiInboxRequest) => ({
        schemaVersion: 'veyviz.forensics.face-search-input.v1' as const,
        source: {
          type: 'registered_recording' as const,
          recordingId: 'recording-ai-1',
          cameraRef: saved.binding.cameraRef,
          scopeRef: saved.binding.scopeRef,
          scopeKind: saved.binding.scopeKind!,
          url: 'https://allowed.example.com/recording-fresh.mp4?token=short',
          interval: saved.requestedInterval,
        },
        subject: {
          personRef: saved.binding.subjectRef!,
          faceUrl,
          minimumConfidence: 0.8,
        },
      })),
      authorizeNotice: jest.fn(async () => true),
      validateResult: jest.fn(async () => undefined),
      applyResult: jest.fn(async () => undefined),
    };
    const aiStore = {
      enqueue: jest.fn(async (saved: AiInboxRequest) => {
        const existing = savedRequests.get(saved.requestId);
        if (existing) {
          expect(existing).toEqual(saved);
          return { jobId: existing.binding.jobId, duplicate: true };
        }
        savedRequests.set(saved.requestId, structuredClone(saved));
        return { jobId: saved.binding.jobId, duplicate: false };
      }),
      claim: jest.fn(async () => [
        {
          schemaVersion: 'veyviz.ai-job.v1.target',
          jobId: request.binding.jobId,
          kind: request.kind,
          binding: request.binding,
          capability: request.capability,
          requestedInterval: request.requestedInterval,
          deadlineAt: request.deadlineAt,
          costBudget: request.costBudget,
          lease: { ...lease, leaseUntil: new Date(Date.now() + 30_000).toISOString() },
        },
      ]),
      getRequest: jest.fn(async (tenantId: string, jobId: string) => {
        const saved = [...savedRequests.values()].find(
          (candidate) =>
            candidate.binding.tenantId === tenantId && candidate.binding.jobId === jobId,
        );
        if (!saved) throw new Error('AI job not found');
        return saved;
      }),
      updateLease: jest.fn(
        async (_grant: unknown, jobId: string, _payload: unknown, action: string) => ({
          jobId,
          action,
        }),
      ),
      recordResult: jest.fn(
        async (
          _grant: unknown,
          jobId: string,
          _result: unknown,
          _now: Date,
          apply: (client: never, saved: AiInboxRequest) => Promise<void>,
        ) => {
          const saved = [...savedRequests.values()].find(
            (candidate) => candidate.binding.jobId === jobId,
          );
          if (!saved) throw new Error('AI job not found');
          await apply({} as never, saved);
          return { jobId, accepted: true };
        },
      ),
    };
    const aiInbox = new AiInboxService(
      aiStore as never,
      authority,
      { publish: jest.fn(async () => undefined) },
      { enabled: true, leaseMs: 30_000, noticeTtlMs: 60_000, maxNoticeAttempts: 3 },
    );
    const processor = new ForensicsProcessorAdapterService();
    const worker = new ForensicsDispatchWorker(
      outbox as never,
      { resolveProcessorEndpointUrl: jest.fn() } as never,
      processor,
      store as never,
      aiInbox,
    );

    await worker.drainOnce();
    expect(aiStore.enqueue).toHaveBeenCalledTimes(1);
    expect(outbox.claimDueDispatches).toHaveBeenCalledWith(1, ['ai_inbox']);
    expect(outbox.markAccepted).toHaveBeenCalledTimes(1);
    expect(store.updateSearch).toHaveBeenCalledTimes(1); // only the start audit so far
    due.push({
      id: 'dispatch-ai-1',
      tenantId: TENANT_ID,
      searchId: 'search-ai-journey',
      taskId: request.binding.jobId,
      personId: 'person-ai-1',
      status: 'processing',
      attemptCount: 2,
      maxAttempts: 3,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      nextAttemptAt: Date.now(),
      request: dispatchRequest,
    });
    outbox.markAccepted.mockResolvedValueOnce({});
    await worker.drainOnce();
    expect(aiStore.enqueue).toHaveBeenCalledTimes(2);
    expect(aiStore.enqueue.mock.calls[0]?.[0]).toEqual(aiStore.enqueue.mock.calls[1]?.[0]);
    expect(outbox.markAccepted).toHaveBeenCalledTimes(2);
    expect(processor.isEnabled()).toBe(false);
    expect(currentSearch?.tasks[0]?.internalStatus).toBe('submitted');

    const claimed = await aiInbox.claim(identity, {
      waitSeconds: 0,
      maxJobs: 1,
      availableSlots: { 'forensics.face_search.v1': 1 },
      installationRef: identity.installationRef,
      sessionEpoch: identity.sessionEpoch,
    });
    expect(claimed.jobs[0]?.input?.source.recordingId).toBe('recording-ai-1');
    expect(authority.getClaimInput).toHaveBeenCalledWith(request);

    await aiInbox.accept(identity, request.binding.jobId, lease);
    const result = {
      boundary: {
        schemaVersion: 'veyviz.ai-job-result-boundary.v1.target',
        resultId: 'ai-result-empty-1',
        binding: request.binding,
        lease,
        status: 'completed',
        observedInterval: request.requestedInterval,
        completeThrough: request.requestedInterval.to,
        coverageState: 'complete',
        evidenceRefs: [],
      },
      facts: { schemaVersion: 'veyviz.forensics.face-search-result.v1', matches: [] },
    };
    await aiInbox.result(identity, request.binding.jobId, result);
    expect(authority.validateResult).toHaveBeenCalledTimes(1);
    expect(authority.applyResult).toHaveBeenCalledTimes(1);
    expect(aiStore.recordResult).toHaveBeenCalledTimes(1);
  });

  it('keeps the production AI configuration reader fail-closed without an owner', async () => {
    await expect(
      unconfiguredForensicsAiFaceSearchConfigurationReader.readCommitted({
        tenantId: TENANT_ID,
        serviceClientId: 'ai-client-1',
        searchId: 'search-unconfigured',
        taskId: 'task-unconfigured',
        recordingId: 'recording-unconfigured',
        cameraRef: 'camera-unconfigured',
        scopeKind: 'site',
        scopeRef: 'site-unconfigured',
        subjectRef: 'person-unconfigured',
        faceAttachmentId: 'face-unconfigured',
        faceUrl: 'https://watchlist.example.test/face-unconfigured.jpg',
      }),
    ).rejects.toThrow(/committed recipe, provider, model and configuration revisions/i);
  });
});
