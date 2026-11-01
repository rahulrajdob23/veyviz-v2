jest.mock('../domains/internal-service-jwt', () => ({
  requireInternalServiceJwt: jest.fn(async () => ({
    sub: 'internal-subject',
    tenantId: 'tenant-a',
    requestedBy: {
      sub: 'forensics-callback',
      principalType: 'client',
    },
  })),
}));

import { buildForensicsCallbackHistoryItem } from '../callbacks/forensics-callback-event';
import { requireInternalServiceJwt } from '../domains/internal-service-jwt';
import { ForensicsDomainService } from '../domains/forensics/forensics.service';
import {
  buildForensicsCallbackHistorySummary,
  buildForensicsSearchReadModel,
} from '../read-models/forensics-read-model';
import {
  ForensicsSearchRecordSchema,
  type ForensicsCallbackEvent,
  type ForensicsSearchRecord,
} from './forensics.types';
import type { ForensicsAuditEventInput, UpdateSearchOptions } from './forensics.store';
import type { ForensicsOwnerFacade } from '../domains/forensics/forensics-owner.facade';

// The owner facade is a required constructor dependency, so these unit tests
// supply a pass-through double. It lives here rather than in the service so that
// a production wiring mistake fails injection instead of silently running with a
// hardcoded callback identity and a policy audit that goes nowhere.
const testFacade = () =>
  ({
    project: (record: ForensicsSearchRecord) => record,
    projectForRead: async (_tenantId: string, record: ForensicsSearchRecord) => record,
    assertCallbackIdentity: () => ({
      sub: 'forensics-callback',
      principalType: 'client' as const,
    }),
    configuredCallbackClient: () => 'forensics-callback',
    recordPolicyAudit: async () => undefined,
    publishSearch: async () => undefined,
  }) as unknown as ForensicsOwnerFacade;

describe('ForensicsDomainService', () => {
  const originalEnv = { ...process.env };
  let currentSearch: ForensicsSearchRecord | undefined;
  const recordedEvents: ForensicsCallbackEvent[] = [];
  const recordedAudits: unknown[] = [];

  const store = {
      canRetrySearch: jest.fn(async () => false),
    findRetrySearch: jest.fn(async () => null as ForensicsSearchRecord | null),
    createSearchId: jest.fn(() => 'search-1'),
    getSearch: jest.fn(async () => currentSearch),
    withTransaction: jest.fn(async <T>(handler: (client: never) => Promise<T>) =>
      handler({} as never),
    ),
    insertCallbackEventTx: jest.fn(
      async (_client: never, _tenantId: string, event: ForensicsCallbackEvent) => {
        recordedEvents.push(event);
        return event.eventId;
      },
    ),
    insertAuditEntryTx: jest.fn(
      async (_client: never, _event: ForensicsAuditEventInput) => undefined,
    ),
    updateSearch: jest.fn(
      async (
        _tenantId: string,
        _searchId: string,
        mutator: (record: ForensicsSearchRecord) => ForensicsSearchRecord | null | undefined,
        options?: UpdateSearchOptions,
      ) => {
        if (!currentSearch) {
          return null;
        }
        const next = mutator(currentSearch);
        if (options?.skipIfNull && next == null) return currentSearch;
        if (!next) {
          return next;
        }
        if (options?.callbackEvent) {
          recordedEvents.push(options.callbackEvent);
        }
        for (const audit of [...(options?.auditEvent ? [options.auditEvent] : []), ...(options?.auditEvents ?? [])]) {
          recordedAudits.push(audit);
          await store.insertAuditEntryTx({} as never, audit);
        }

        const callbackHistory = buildForensicsCallbackHistorySummary(
          recordedEvents.map((event) =>
            buildForensicsCallbackHistoryItem(event, {
              outcome: event.outcome,
              rejectionReason: event.rejectionReason,
              processedAt: event.processedAt,
            }),
          ),
          next.id,
        );
        currentSearch = buildForensicsSearchReadModel({
          ...next,
          callbackHistory,
          tasks: next.tasks.map((task) => ({
            ...task,
            callbackHistory: buildForensicsCallbackHistorySummary(
              recordedEvents
                .filter((event) => event.taskId === task.taskId)
                .map((event) =>
                  buildForensicsCallbackHistoryItem(event, {
                    outcome: event.outcome,
                    rejectionReason: event.rejectionReason,
                    processedAt: event.processedAt,
                  }),
                ),
              task.taskId,
              task.processorJobId,
            ),
          })),
        });
        return currentSearch;
      },
    ),
  };

  const processor = {
    buildCallbackUrl: jest.fn(
      () => 'https://hub.example.com/ingest-api/api/forensics/callbacks/search-results',
    ),
    isEnabled: jest.fn(() => true),
    assertSourceAllowed: jest.fn(),
  };

  const dispatchOutbox = {
    persistSearchAndDispatches: jest.fn(async (search) => {
      currentSearch = search;
      return search;
    }),
  };

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      FORENSICS_INTERNAL_JWT_ISSUER: 'https://issuer.example/realms/demo',
      FORENSICS_INTERNAL_JWT_AUDIENCE: 'hub-api',
      FORENSICS_INTERNAL_JWKS_URL:
        'https://issuer.example/realms/demo/protocol/openid-connect/certs',
      FORENSICS_ALLOW_LEGACY_PREHYDRATED_START: 'true',
      FORENSICS_CALLBACK_CLIENT_ID: 'forensics-callback',
      AI_SERVICE_DEPLOYMENT_MODE: 'cloud',
      NODE_ENV: 'test',
    };
    currentSearch = undefined;
    recordedEvents.length = 0;
    recordedAudits.length = 0;
    jest.clearAllMocks();
    store.findRetrySearch.mockResolvedValue(null);
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('durably accepts a search before any processor dispatch is attempted', async () => {
    const service = new ForensicsDomainService(
      store as never,
      processor as never,
      dispatchOutbox as never,
      testFacade(),
      { purgeTenant: jest.fn() } as never,
    );

    const result = await service.startSearch({
      tenantId: 'tenant-a',
      internalToken: 'jwt-token',
      body: {
        source: {
          type: 'approvedUrl',
          url: 'https://allowed.example.com/video.mp4',
        },
        people: [
          {
            personId: 'person-1',
            personName: 'Person 1',
            faceUrl: 'https://allowed.example.com/face.jpg',
            faceRef: 'face-ref-123',
          },
        ],
      },
    });

    expect(result.data?.id).toBe('search-1');
    expect(result.data?.status).toBe('queued');
    expect(dispatchOutbox.persistSearchAndDispatches).toHaveBeenCalledTimes(1);
    expect(processor.buildCallbackUrl).toHaveBeenCalledTimes(1);
    expect(result.data?.tasks[0]?.internalStatus).toBe('dispatch_pending');
    expect(result.data?.tasks[0]?.acceptedAt).toBeDefined();
  });

  it('rejects legacy pre-hydrated start envelopes unless the non-production flag is explicit', async () => {
    delete process.env.FORENSICS_ALLOW_LEGACY_PREHYDRATED_START;
    const service = new ForensicsDomainService(
      store as never,
      processor as never,
      dispatchOutbox as never,
      testFacade(),
      { purgeTenant: jest.fn() } as never,
    );

    await expect(
      service.startSearch({
        tenantId: 'tenant-a',
        internalToken: 'jwt-token',
        body: {
          source: { type: 'approvedUrl', url: 'https://allowed.example.com/video.mp4' },
          people: [
            {
              personId: 'person-1',
              personName: 'Person 1',
              faceUrl: 'https://allowed.example.com/face.jpg',
            },
          ],
        },
      }),
    ).rejects.toThrow('legacy pre-hydrated forensics start envelope is disabled');
    expect(dispatchOutbox.persistSearchAndDispatches).not.toHaveBeenCalled();
  });

  it('rejects mutable principal context that differs from verified JWT claims', async () => {
    currentSearch = buildSearchRecord({
      searchId: 'search-1',
      taskId: 'task-1',
      personId: 'person-1',
      personName: 'Person 1',
      status: 'queued',
    });
    const service = new ForensicsDomainService(
      store as never,
      processor as never,
      dispatchOutbox as never,
      testFacade(),
      { purgeTenant: jest.fn() } as never,
    );

    await expect(
      service.getSearch({
        tenantId: 'tenant-a',
        internalToken: 'jwt-token',
        id: 'search-1',
        authContext: { sub: 'attacker', principalType: 'user' },
      }),
    ).rejects.toThrow('principal context does not match verified internal JWT');
  });

  it('rejects a mismatched start-envelope principal before owner hydration', async () => {
    const service = new ForensicsDomainService(
      store as never,
      processor as never,
      dispatchOutbox as never,
      testFacade(),
      { purgeTenant: jest.fn() } as never,
    );
    await expect(
      service.startSearch({
        tenantId: 'tenant-a',
        internalToken: 'jwt-token',
        body: {
          request: {
            personIds: ['person-1'],
            source: { type: 'approvedUrl', url: 'https://allowed.example.com/video.mp4' },
          },
          requestedBy: { sub: 'attacker', principalType: 'user' },
        },
      }),
    ).rejects.toThrow('principal context does not match verified internal JWT');
  });

  it('rejects a mismatched callback-envelope principal', async () => {
    const service = new ForensicsDomainService(
      store as never,
      processor as never,
      dispatchOutbox as never,
      testFacade(),
      { purgeTenant: jest.fn() } as never,
    );
    await expect(
      service.ingestCallback({
        tenantId: 'tenant-a',
        internalToken: 'jwt-token',
        authContext: { sub: 'attacker', principalType: 'client' },
        body: { searchId: 'search-1', taskId: 'task-1', status: 'done' },
      }),
    ).rejects.toThrow('principal context does not match verified internal JWT');
  });

  it('rejects a tenant envelope that differs from verified JWT claims', async () => {
    jest.mocked(requireInternalServiceJwt).mockResolvedValueOnce({
      tenantId: 'tenant-b',
      requestedBy: { sub: 'forensics-callback', principalType: 'client' },
    });
    const service = new ForensicsDomainService(
      store as never,
      processor as never,
      dispatchOutbox as never,
      testFacade(),
      { purgeTenant: jest.fn() } as never,
    );

    await expect(
      service.getSearch({
        tenantId: 'tenant-a',
        internalToken: 'jwt-token',
        id: 'search-1',
      }),
    ).rejects.toThrow('verified tenant context is invalid');
  });

  it('keeps forensics available but rejects new searches when processor is not configured', async () => {
    processor.isEnabled.mockReturnValueOnce(false);
    const service = new ForensicsDomainService(
      store as never,
      processor as never,
      dispatchOutbox as never,
      testFacade(),
      { purgeTenant: jest.fn() } as never,
    );

    await expect(
      service.startSearch({
        tenantId: 'tenant-a',
        internalToken: 'jwt-token',
        body: {
          source: {
            type: 'approvedUrl',
            url: 'https://allowed.example.com/video.mp4',
          },
          people: [
            {
              personId: 'person-1',
              personName: 'Person 1',
              faceUrl: 'https://allowed.example.com/face.jpg',
            },
          ],
        },
      }),
    ).rejects.toThrow(/processor integration is not configured/i);
    expect(dispatchOutbox.persistSearchAndDispatches).not.toHaveBeenCalled();
  });

  it('rejects blank tenant ids before forensics search start persistence', async () => {
    const service = new ForensicsDomainService(
      store as never,
      processor as never,
      dispatchOutbox as never,
      testFacade(),
      { purgeTenant: jest.fn() } as never,
    );

    await expect(
      service.startSearch({
        tenantId: '   ',
        internalToken: 'jwt-token',
        body: {
          source: {
            type: 'approvedUrl',
            url: 'https://allowed.example.com/video.mp4',
          },
          people: [
            {
              personId: 'person-1',
              personName: 'Person 1',
              faceUrl: 'https://allowed.example.com/face.jpg',
            },
          ],
        },
      }),
    ).rejects.toThrow('tenantId is required');
    expect(dispatchOutbox.persistSearchAndDispatches).not.toHaveBeenCalled();
  });

  it('dedupes repeated callback deliveries and keeps terminal state monotonic', async () => {
    currentSearch = buildSearchRecord({
      searchId: 'search-1',
      taskId: 'task-1',
      personId: 'person-1',
      personName: 'Person 1',
      status: 'done',
      results: [
        {
          id: 'result-1',
          personId: 'person-1',
          personName: 'Person 1',
          frameUrl: 'https://allowed.example.com/frame.jpg',
        },
      ],
    });

    const service = new ForensicsDomainService(
      store as never,
      processor as never,
      dispatchOutbox as never,
      testFacade(),
      { purgeTenant: jest.fn() } as never,
    );

    await service.ingestCallback({
      tenantId: 'tenant-a',
      internalToken: 'jwt-token',
      body: {
        searchId: 'search-1',
        taskId: 'task-1',
        status: 'running',
      },
    });

    await service.ingestCallback({
      tenantId: 'tenant-a',
      internalToken: 'jwt-token',
      body: {
        searchId: 'search-1',
        taskId: 'task-1',
        status: 'running',
      },
    });

    expect(recordedEvents).toHaveLength(1);
    expect(recordedAudits).toHaveLength(2);
    expect(currentSearch.tasks[0].status).toBe('done');
    expect(currentSearch.tasks[0].internalStatus).toBe('completed');
    expect(currentSearch.tasks[0].results).toHaveLength(1);
    expect(currentSearch!.callbackHistory!.total).toBe(1);
  });

  it.each([undefined, 'Worker display name'])('uses committed callback context when optional personName is %s', async (suppliedName) => {
    currentSearch = buildSearchRecord({ searchId: 'search-1', taskId: 'task-1', personId: 'person-1', personName: 'Person 1', status: 'queued' });
    currentSearch.source = { type: 'recording', recordingId: 'recording-1', cameraId: 'camera-1', siteId: 'site-1' };
    const facade = testFacade();
    const project = jest.spyOn(facade, 'project');
    const service = new ForensicsDomainService(store as never, processor as never, dispatchOutbox as never, facade, {} as never);
    const body = { searchId: 'search-1', taskId: 'task-1', status: 'done', results: [{ personId: 'person-1',
      ...(suppliedName ? { personName: suppliedName } : {}), frameUrl: 'https://allowed.example.com/frame.jpg' }] };
    await service.ingestCallback({ tenantId: 'tenant-a', internalToken: 'jwt-token', body });
    const expectedName = suppliedName ?? 'Person 1';
    expect(currentSearch!.results[0]).toMatchObject({ personId: 'person-1', personName: expectedName, taskId: 'task-1' });
    expect(recordedEvents[0].results?.[0]).toMatchObject({ personId: 'person-1', personName: expectedName, taskId: 'task-1' });
    expect(recordedEvents[0].requestSnapshot?.person).toMatchObject({ personId: 'person-1', personName: 'Person 1' });
    expect(recordedEvents[0].payloadSnapshot).toEqual(body);
    expect(project.mock.calls[0][0].results[0].personName).toBe(expectedName);
    const eventId = recordedEvents[0].eventId, resultId = currentSearch!.results[0].id;
    await service.ingestCallback({ tenantId: 'tenant-a', internalToken: 'jwt-token', body });
    expect(recordedEvents).toHaveLength(1);
    expect(recordedEvents[0].eventId).toBe(eventId);
    expect(currentSearch!.results).toHaveLength(1);
    expect(currentSearch!.results[0].id).toBe(resultId);
  });

  it.each([
    ['person', { results: [{ personId: 'other-person' }] }],
    ['camera', { results: [{ personId: 'person-1', cameraId: 'other-camera' }] }],
    ['site', { results: [{ personId: 'person-1', siteId: 'other-site' }] }],
    ['zone', { results: [{ personId: 'person-1', zoneId: 'other-zone' }] }],
    ['task', { results: [{ personId: 'person-1', taskId: 'other-task' }] }],
    ['recording', { results: [{ personId: 'person-1', sourceSnapshot: { sourceType: 'recording', recordingId: 'other-recording' } }] }],
    ['source type', { sourceSnapshot: { sourceType: 'approvedUrl' } }],
    ['outer source', { sourceSnapshot: { sourceType: 'recording', cameraId: 'other-camera' } }],
    ['face subject', { results: [{ personId: 'person-1', faceRefs: [{ personId: 'other-person' }] }] }],
    ['outer face subject', { faceRefs: [{ personId: 'other-person' }] }],
    ['evidence subject', { evidenceRefs: [{ evidenceId: 'evidence-1', kind: 'frame', personId: 'other-person' }] }],
    ['evidence task', { results: [{ personId: 'person-1', evidenceRefs: [{ evidenceId: 'evidence-1', kind: 'frame', taskId: 'other-task' }] }] }],
    ['tenant', { tenantId: 'other-tenant' }],
    ['request person', { requestSnapshot: { person: { personId: 'other-person', personName: 'Other', faceUrl: 'https://allowed.example.com/other.jpg' } } }],
    ['timestamp', { results: [{ personId: 'person-1', capturedAt: 'not-a-timestamp' }] }],
    ['source timestamp', { sourceSnapshot: { sourceType: 'recording', capturedAt: 'not-a-timestamp' } }],
  ] as Array<[string, Record<string, unknown>]>)('refuses wrong callback %s before any writes', async (_name, fields) => {
    currentSearch = buildSearchRecord({ searchId: 'search-1', taskId: 'task-1', personId: 'person-1', personName: 'Person 1', status: 'queued' });
    currentSearch.source = { type: 'recording', recordingId: 'recording-1', cameraId: 'camera-1', siteId: 'site-1', zoneId: 'zone-1' };
    const before = JSON.stringify(currentSearch);
    const service = new ForensicsDomainService(store as never, processor as never, dispatchOutbox as never, testFacade(), { purgeTenant: jest.fn() } as never);

    await expect(service.ingestCallback({ tenantId: 'tenant-a', internalToken: 'jwt-token',
      body: { searchId: 'search-1', taskId: 'task-1', status: 'done', ...fields },
    })).rejects.toThrow(/Callback/);

    expect(JSON.stringify(currentSearch)).toBe(before);
    expect(store.updateSearch).not.toHaveBeenCalled();
    expect(store.insertCallbackEventTx).not.toHaveBeenCalled();
    expect(store.insertAuditEntryTx).not.toHaveBeenCalled();
    expect(recordedEvents).toHaveLength(0);
    expect(recordedAudits).toHaveLength(0);
  });

  it('accepts declared source correlation and leaves a sibling task unchanged', async () => {
    currentSearch = buildSearchRecord({ searchId: 'search-1', taskId: 'task-1', personId: 'person-1', personName: 'Person 1', status: 'queued' });
    currentSearch.source = { type: 'recording', recordingId: 'recording-1', cameraId: 'camera-1', siteId: 'site-1', zoneId: 'zone-1' };
    const sibling = { ...currentSearch.tasks[0], taskId: 'task-2', personId: 'person-2', personName: 'Person 2' };
    currentSearch.tasks.push(sibling);
    currentSearch.people.push({ personId: 'person-2', personName: 'Person 2', faceUrl: 'https://allowed.example.com/face2.jpg' });
    const service = new ForensicsDomainService(store as never, processor as never, dispatchOutbox as never, testFacade(), { purgeTenant: jest.fn() } as never);
    const body = { searchId: 'search-1', taskId: 'task-1', status: 'done', results: [{ personId: 'person-1', cameraId: 'camera-1', siteId: 'site-1', zoneId: 'zone-1',
      capturedAt: '2026-04-18T00:00:02.000Z', sourceSnapshot: { sourceType: 'recording', recordingId: 'recording-1' }, faceRefs: [{ personId: 'person-1' }] }] };
    await service.ingestCallback({ tenantId: 'tenant-a', internalToken: 'jwt-token', body });
    await service.ingestCallback({ tenantId: 'tenant-a', internalToken: 'jwt-token', body });
    await service.ingestCallback({ tenantId: 'tenant-a', internalToken: 'jwt-token', body: { searchId: 'search-1', taskId: 'task-1', status: 'running', results: [] } });
    const read = await service.getSearch({ tenantId: 'tenant-a', internalToken: 'jwt-token', searchId: 'search-1' });
    expect(read.data?.tasks[0].status).toBe('done');
    expect(read.data?.items ?? currentSearch.results).toHaveLength(1);
    expect(currentSearch.tasks[1].status).toBe(sibling.status);
    expect(currentSearch.tasks[1].results).toEqual([]);
    expect(recordedEvents).toHaveLength(2);
  });

  it.each(['running', 'done', 'error'])('refuses a late %s callback to a cancelled task before receipt or result writes', async (status) => {
    currentSearch = buildSearchRecord({ searchId: 'search-1', taskId: 'task-1', personId: 'person-1', personName: 'Person 1', status: 'error' });
    currentSearch.tasks[0].internalStatus = 'cancelled';
    currentSearch.tasks[0].cancelledAt = '2026-04-18T00:01:00.000Z';
    const before = JSON.stringify(currentSearch);
    const service = new ForensicsDomainService(store as never, processor as never, dispatchOutbox as never, testFacade(), { purgeTenant: jest.fn() } as never);
    await expect(service.ingestCallback({ tenantId: 'tenant-a', internalToken: 'jwt-token', body: {
      searchId: 'search-1', taskId: 'task-1', status, results: [{ personId: 'person-1' }],
    } })).rejects.toThrow('Forensics task is cancelled');
    expect(JSON.stringify(currentSearch)).toBe(before);
    expect(recordedEvents).toHaveLength(0);
    expect(recordedAudits).toHaveLength(0);
  });

  it.each(['2026-04-17T23:59:59.999Z', '2026-04-18T00:00:10.000Z'])('refuses capturedAt %s outside owner [from,to) before any writes', async (capturedAt) => {
    currentSearch = buildSearchRecord({ searchId: 'search-1', taskId: 'task-1', personId: 'person-1', personName: 'Person 1', status: 'queued' });
    currentSearch.source = { type: 'recording', recordingId: 'recording-1', recordingInterval: {
      from: '2026-04-18T00:00:00.000Z', to: '2026-04-18T00:00:10.000Z', basis: 'recordings_owner' } };
    const service = new ForensicsDomainService(store as never, processor as never, dispatchOutbox as never, testFacade(), {} as never);
    await expect(service.ingestCallback({ tenantId: 'tenant-a', internalToken: 'jwt-token', body: {
      searchId: 'search-1', taskId: 'task-1', status: 'done', results: [{ personId: 'person-1', capturedAt }],
    } })).rejects.toThrow('outside the committed recording interval');
    expect(store.updateSearch).not.toHaveBeenCalled(); expect(recordedEvents).toHaveLength(0); expect(recordedAudits).toHaveLength(0);
  });

  it('retries only failed siblings using fresh owner hydration and immutable predecessor; durable replay does not hydrate or dispatch again', async () => {
    const old = buildSearchRecord({ searchId: 'previous', taskId: 'old-task', personId: 'person-1', personName: 'Person 1', status: 'error' });
    old.source = { type: 'recording', recordingId: 'recording-1', cameraId: 'camera-1', url: 'https://expired.example/old.mp4' };
    old.tasks.push({ ...old.tasks[0], taskId: 'done-task', personId: 'person-2', status: 'done', internalStatus: 'completed' });
    currentSearch = old; const immutable = JSON.stringify(old);
    const facade = Object.assign(testFacade(), { authorizeMutation: jest.fn(async () => undefined), hydrateStart: jest.fn(async () => ({
      source: { type: 'recording' as const, recordingId: 'recording-1', cameraId: 'camera-1', url: 'https://current.example/fresh.mp4' },
      people: [{ personId: 'person-1', personName: 'Person 1', faceUrl: 'https://current.example/fresh-face.jpg' }], requestedBy: { sub: 'user-a', principalType: 'user' as const },
    })) });
    const service = new ForensicsDomainService(store as never, processor as never, dispatchOutbox as never, facade, {} as never);
    const humanClaims = { tenantId: 'tenant-a', requestedBy: { sub: 'user-a', principalType: 'user' } } as never;
    jest.mocked(requireInternalServiceJwt).mockResolvedValueOnce(humanClaims);
    const retried = await service.retrySearch({ tenantId: 'tenant-a', internalToken: 'jwt-token', id: 'previous', body: { retryKey: 'double-click' } });
    expect(retried.data.predecessorSearchId).toBe('previous');
    expect(retried.data.tasks).toHaveLength(1); expect(retried.data.tasks[0].taskId).not.toBe('old-task');
    expect(retried.data.source).toMatchObject({ url: 'https://current.example/fresh.mp4' });
    expect(facade.hydrateStart).toHaveBeenCalledWith('tenant-a', expect.objectContaining({ request: { personIds: ['person-1'], source: { type: 'recording', recordingId: 'recording-1' } } }));
    expect(JSON.stringify(old)).toBe(immutable);
    store.findRetrySearch.mockResolvedValue(currentSearch!);
    jest.mocked(requireInternalServiceJwt).mockResolvedValueOnce(humanClaims);
    const replay = await service.retrySearch({ tenantId: 'tenant-a', internalToken: 'jwt-token', id: 'previous', body: { retryKey: 'double-click' } });
    expect(replay.data.id).toBe(retried.data.id);
    expect(facade.hydrateStart).toHaveBeenCalledTimes(1); expect(dispatchOutbox.persistSearchAndDispatches).toHaveBeenCalledTimes(1);
  });

  it('refuses retry for a legacy URL source instead of copying old media authority', async () => {
    currentSearch = buildSearchRecord({ searchId: 'previous', taskId: 'old-task', personId: 'person-1', personName: 'Person 1', status: 'error' });
    const facade = Object.assign(testFacade(), { authorizeMutation: jest.fn(async () => undefined) });
    const service = new ForensicsDomainService(store as never, processor as never, dispatchOutbox as never, facade, {} as never);
    jest.mocked(requireInternalServiceJwt).mockResolvedValueOnce({ tenantId: 'tenant-a', requestedBy: { sub: 'user-a', principalType: 'user' } } as never);
    await expect(service.retrySearch({ tenantId: 'tenant-a', internalToken: 'jwt-token', id: 'previous', body: { retryKey: 'click' } })).rejects.toThrow('legacy URL sources cannot be rehydrated');
    expect(dispatchOutbox.persistSearchAndDispatches).not.toHaveBeenCalled();
  });

  it('stores rejection history when a callback targets an unknown task', async () => {
    currentSearch = buildSearchRecord({
      searchId: 'search-1',
      taskId: 'task-1',
      personId: 'person-1',
      personName: 'Person 1',
      status: 'queued',
    });

    const service = new ForensicsDomainService(
      store as never,
      processor as never,
      dispatchOutbox as never,
      testFacade(),
      { purgeTenant: jest.fn() } as never,
    );

    await expect(
      service.ingestCallback({
        tenantId: 'tenant-a',
        internalToken: 'jwt-token',
        body: {
          searchId: 'search-1',
          taskId: 'task-missing',
          status: 'error',
          error: 'missing task',
        },
      }),
    ).rejects.toThrow('Forensics task task-missing not found');

    expect(recordedEvents).toHaveLength(1);
    expect(recordedEvents[0]?.outcome).toBe('rejected');
    expect(recordedAudits).toHaveLength(1);
    expect(currentSearch!.callbackHistory!.total).toBe(1);
    expect(currentSearch!.callbackHistory!.items[0]?.outcome).toBe('rejected');
    expect(store.insertAuditEntryTx).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        eventType: 'forensics.callback.rejected',
        taskId: 'task-missing',
      }),
    );
  });

  it.each(['done', 'error'] as const)(
    'keeps a zero-result %s callback distinct from a match',
    async (status) => {
      currentSearch = buildSearchRecord({
        searchId: 'search-empty',
        taskId: 'task-empty',
        personId: 'person-1',
        personName: 'Person 1',
        status: 'running',
      });
      const service = new ForensicsDomainService(
        store as never,
        processor as never,
        dispatchOutbox as never,
        testFacade(),
        { purgeTenant: jest.fn() } as never,
      );
      await service.ingestCallback({
        tenantId: 'tenant-a',
        internalToken: 'jwt-token',
        body: {
          searchId: 'search-empty',
          taskId: 'task-empty',
          status,
          results: [],
          ...(status === 'error' ? { error: 'processor unavailable' } : {}),
        },
      });
      expect(currentSearch.tasks[0].status).toBe(status);
      expect(currentSearch.tasks[0].results).toEqual([]);
      expect(currentSearch.tasks[0].error).toBe(
        status === 'error' ? 'processor unavailable' : undefined,
      );
      expect(currentSearch.publicStatus?.truthfulStatus).toBe(status);
    },
  );

  it('preserves partial results on error callbacks', async () => {
    currentSearch = buildSearchRecord({
      searchId: 'search-1',
      taskId: 'task-1',
      personId: 'person-1',
      personName: 'Person 1',
      status: 'running',
    });

    const service = new ForensicsDomainService(
      store as never,
      processor as never,
      dispatchOutbox as never,
      testFacade(),
      { purgeTenant: jest.fn() } as never,
    );

    await service.ingestCallback({
      tenantId: 'tenant-a',
      internalToken: 'jwt-token',
      body: {
        searchId: 'search-1',
        taskId: 'task-1',
        status: 'error',
        error: 'face index unavailable',
        results: [
          {
            personId: 'person-1',
            personName: 'Person 1',
            frameUrl: 'https://allowed.example.com/frame.jpg',
            snippetUrl: 'https://allowed.example.com/snippet.jpg',
          },
        ],
      },
    });

    expect(currentSearch.tasks[0].status).toBe('error');
    expect(currentSearch.tasks[0].internalStatus).toBe('failed');
    expect(currentSearch.tasks[0].results).toHaveLength(1);
    expect(currentSearch.tasks[0].error).toBe('face index unavailable');
    expect(currentSearch!.publicStatus!.truthfulStatus).toBe('partial');
    expect(recordedAudits).toHaveLength(2);
  });

  it('allows a late successful callback to recover a timed out task', async () => {
    currentSearch = buildSearchRecord({
      searchId: 'search-timeout',
      taskId: 'task-timeout',
      personId: 'person-timeout',
      personName: 'Timed Out Person',
      status: 'error',
    });
    currentSearch.tasks[0].internalStatus = 'timed_out';
    currentSearch.tasks[0].timedOutAt = '2026-04-18T00:02:00.000Z';

    const service = new ForensicsDomainService(
      store as never,
      processor as never,
      dispatchOutbox as never,
      testFacade(),
      { purgeTenant: jest.fn() } as never,
    );

    await service.ingestCallback({
      tenantId: 'tenant-a',
      internalToken: 'jwt-token',
      body: {
        searchId: 'search-timeout',
        taskId: 'task-timeout',
        status: 'done',
        results: [
          {
            personId: 'person-timeout',
            personName: 'Timed Out Person',
            frameUrl: 'https://allowed.example.com/frame-timeout.jpg',
          },
        ],
      },
    });

    expect(currentSearch.tasks[0].status).toBe('done');
    expect(currentSearch.tasks[0].internalStatus).toBe('completed');
    expect(currentSearch!.publicStatus!.status).toBe('done');
  });

  it('reads back a persisted accepted search by id', async () => {
    currentSearch = buildSearchRecord({
      searchId: 'search-lookup',
      taskId: 'task-lookup',
      personId: 'person-lookup',
      personName: 'Lookup Person',
      status: 'queued',
    });
    const persistedSearch = currentSearch;

    const service = new ForensicsDomainService(
      store as never,
      processor as never,
      dispatchOutbox as never,
      testFacade(),
      { purgeTenant: jest.fn() } as never,
    );

    const response = await service.getSearch({
      tenantId: 'tenant-a',
      internalToken: 'jwt-token',
      searchId: 'search-lookup',
    });

    expect(response.data).not.toBeNull();
    expect(response.data?.id).toBe('search-lookup');
    expect(response.data?.canRetry).toBe(false);
    expect(store.canRetrySearch).toHaveBeenCalledWith(persistedSearch);
    expect(store.getSearch).toHaveBeenCalledWith('tenant-a', 'search-lookup');
  });

  it('returns a null read model for a missing accepted search lookup', async () => {
    currentSearch = undefined;
    const service = new ForensicsDomainService(
      store as never,
      processor as never,
      dispatchOutbox as never,
      testFacade(),
      { purgeTenant: jest.fn() } as never,
    );

    const response = await service.getSearch({
      tenantId: 'tenant-a',
      internalToken: 'jwt-token',
      searchId: 'search-missing',
    });

    expect(response.data).toBeNull();
    expect(store.getSearch).toHaveBeenCalledWith('tenant-a', 'search-missing');
  });
});

function buildSearchRecord(input: {
  searchId: string;
  taskId: string;
  personId: string;
  personName: string;
  status: 'queued' | 'running' | 'done' | 'error';
  results?: Array<{
    id?: string;
    personId: string;
    personName: string;
    frameUrl?: string;
    snippetUrl?: string;
    recordingUrl?: string;
    description?: string;
  }>;
}) {
  return ForensicsSearchRecordSchema.parse({
    id: input.searchId,
    tenantId: 'tenant-a',
    status: input.status,
    createdAt: '2026-04-18T00:00:00.000Z',
    updatedAt: '2026-04-18T00:00:00.000Z',
    source: {
      type: 'approvedUrl',
      url: 'https://allowed.example.com/video.mp4',
    },
    people: [
      {
        personId: input.personId,
        personName: input.personName,
        faceUrl: 'https://allowed.example.com/face.jpg',
      },
    ],
    tasks: [
      {
        taskId: input.taskId,
        personId: input.personId,
        personName: input.personName,
        status: input.status,
        internalStatus:
          input.status === 'queued'
            ? 'dispatch_pending'
            : input.status === 'running'
              ? 'running'
              : input.status === 'done'
                ? 'completed'
                : 'failed',
        acceptedAt: '2026-04-18T00:00:00.000Z',
        submittedAt: '2026-04-18T00:00:00.000Z',
        updatedAt: '2026-04-18T00:00:00.000Z',
        completedAt:
          input.status === 'done' || input.status === 'error'
            ? '2026-04-18T00:01:00.000Z'
            : undefined,
        results: input.results ?? [],
      },
    ],
    results: input.results ?? [],
    errors: [],
  });
}
