import { ForensicsDispatchWorker } from './forensics-dispatch.worker';
import { type ForensicsSearchRecord } from '../services/forensics.types';
import type { TimedOutTaskRef } from '../services/forensics.store';

describe('ForensicsDispatchWorker', () => {
  const originalEnv = { ...process.env };
  let currentSearch: ForensicsSearchRecord | undefined;

  const store = {
    findTimedOutTasks: jest.fn(
      async (_cutoffIso: string, _limit: number): Promise<TimedOutTaskRef[]> => [],
    ),
    updateSearch: jest.fn(
      async (
        _tenantId: string,
        _searchId: string,
        mutator: (record: ForensicsSearchRecord) => ForensicsSearchRecord | null | undefined,
      ) => {
        currentSearch =
          mutator(
            currentSearch ?? {
              id: 'search-1',
              tenantId: 'tenant-a',
              status: 'queued' as const,
              createdAt: '2026-04-09T00:00:00.000Z',
              updatedAt: '2026-04-09T00:00:00.000Z',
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
              tasks: [
                {
                  taskId: 'task-1',
                  personId: 'person-1',
                  personName: 'Person 1',
                  status: 'queued' as const,
                  internalStatus: 'dispatch_pending' as const,
                  acceptedAt: '2026-04-09T00:00:00.000Z',
                  submittedAt: '2026-04-09T00:00:00.000Z',
                  updatedAt: '2026-04-09T00:00:00.000Z',
                },
              ],
              results: [],
              errors: [],
            },
          ) ?? undefined;
        return currentSearch;
      },
    ),
  };

  const outbox = {
    isDispatchCurrent: jest.fn(async () => true),
    claimDueDispatches: jest.fn(),
    markAccepted: jest.fn(),
    markRetry: jest.fn(),
    markDead: jest.fn(),
  };

  const processor = {
    isEnabled: jest.fn(() => true),
    submitSearchTask: jest.fn(),
  };

  const processorConfig = {
    resolveProcessorEndpointUrl: jest.fn(async () => 'https://processor.example.com/api/search'),
    requireAssignedEndpoint: jest.fn(async () => ({ endpoint: 'https://approved.example.com/search', version: 'endpoint-v1' })),
    acquireDeliveryLease: jest.fn(async () => ({ id: 'lease-a', expiresAt: Date.now() + 15_000 })),
    releaseDeliveryLease: jest.fn(async () => undefined),
  };

  const requireCurrentSearch = () => {
    if (!currentSearch) {
      throw new Error('expected current search to be updated');
    }
    return currentSearch;
  };

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      AI_SERVICE_DEPLOYMENT_MODE: 'cloud',
      FORENSICS_DISPATCH_POLL_MS: '1000',
      FORENSICS_DISPATCH_BATCH_SIZE: '10',
      FORENSICS_DISPATCH_MAX_ATTEMPTS: '3',
      FORENSICS_DISPATCH_INITIAL_BACKOFF_MS: '250',
      FORENSICS_DISPATCH_MAX_BACKOFF_MS: '1000',
    };
    currentSearch = undefined;
    jest.clearAllMocks();
    outbox.claimDueDispatches.mockReset();
    outbox.isDispatchCurrent.mockResolvedValue(true);
    outbox.markDead.mockImplementation(async (record, _message, mutate) => {
      if (mutate) await store.updateSearch(record.tenantId, record.searchId, mutate);
    });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('sweeps timeouts even when claims remain continuously available', async () => {
    process.env.FORENSICS_DISPATCH_BATCH_SIZE = '2';
    const record = { id: 'dispatch', tenantId: 'tenant-a', searchId: 'search-1', taskId: 'task-1',
      personId: 'person-1', attemptCount: 1, maxAttempts: 3, request: { target: 'processor' } };
    outbox.claimDueDispatches.mockResolvedValue([record]);
    processor.submitSearchTask.mockResolvedValue({ accepted: true });
    const worker = new ForensicsDispatchWorker(outbox as never, processorConfig as never, processor as never, store as never);

    await worker.drainOnce();

    expect(store.findTimedOutTasks).toHaveBeenCalledTimes(1);
    expect(outbox.claimDueDispatches).toHaveBeenCalledTimes(2);
    expect(store.findTimedOutTasks.mock.invocationCallOrder[0]).toBeLessThan(outbox.claimDueDispatches.mock.invocationCallOrder[0]);
  });

  it('does not submit a claim received after shutdown starts', async () => {
    const worker = new ForensicsDispatchWorker(outbox as never, processorConfig as never, processor as never, store as never);
    outbox.claimDueDispatches.mockImplementationOnce(async () => {
      await worker.onModuleDestroy();
      return [{ id: 'dispatch', tenantId: 'tenant-a', searchId: 'search-1', taskId: 'task-1',
        attemptCount: 1, maxAttempts: 3, request: { target: 'processor' } }];
    });

    await worker.drainOnce();

    expect(processor.submitSearchTask).not.toHaveBeenCalled();
  });

  it('terminates an over-budget recovered claim without another processor submission', async () => {
    const record = {
      id: 'dispatch-expired', tenantId: 'tenant-a', searchId: 'search-1',
      taskId: 'task-1', personId: 'person-1', status: 'processing',
      attemptCount: 4, maxAttempts: 3, createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(), nextAttemptAt: Date.now(),
      request: { target: 'processor' },
    };
    outbox.claimDueDispatches.mockResolvedValueOnce([record]).mockResolvedValueOnce([]);
    const worker = new ForensicsDispatchWorker(
      outbox as never, processorConfig as never, processor as never, store as never,
    );

    await worker.drainOnce();

    expect(processorConfig.resolveProcessorEndpointUrl).not.toHaveBeenCalled();
    expect(processor.submitSearchTask).not.toHaveBeenCalled();
    expect(outbox.markRetry).not.toHaveBeenCalled();
    expect(outbox.markDead).toHaveBeenCalledWith(
      record, 'processor_acceptance_unknown', expect.any(Function),
    );
    expect(requireCurrentSearch().tasks[0].errorDetail?.code).toBe('processor_acceptance_unknown');
  });

  it('does not resubmit an expired processor claim after restart', async () => {
    const record = { id: 'dispatch-recovered', tenantId: 'tenant-a', searchId: 'search-1', taskId: 'task-1',
      personId: 'person-1', attemptCount: 2, maxAttempts: 3, request: { target: 'processor' } };
    outbox.claimDueDispatches.mockResolvedValueOnce([record]).mockResolvedValueOnce([]);
    const worker = new ForensicsDispatchWorker(outbox as never, processorConfig as never, processor as never, store as never);
    await worker.drainOnce();
    expect(processor.submitSearchTask).not.toHaveBeenCalled();
    expect(outbox.markDead).toHaveBeenCalledWith(record, 'processor_acceptance_unknown', expect.any(Function));
    expect(requireCurrentSearch().tasks[0].errorDetail).toEqual(expect.objectContaining({
      code: 'processor_acceptance_unknown', retryable: false,
    }));
  });

  it('suppresses a cancelled processing claim before external submission', async () => {
    const record = { id: 'dispatch-cancelled', tenantId: 'tenant-a', searchId: 'search-1', taskId: 'task-1',
      attemptCount: 1, maxAttempts: 3, request: { target: 'processor' } };
    outbox.claimDueDispatches.mockResolvedValueOnce([record]).mockResolvedValueOnce([]);
    outbox.isDispatchCurrent.mockResolvedValue(false);
    await new ForensicsDispatchWorker(outbox as never, processorConfig as never, processor as never, store as never).drainOnce();
    expect(processor.submitSearchTask).not.toHaveBeenCalled();
    expect(outbox.markAccepted).not.toHaveBeenCalled();
    expect(outbox.markRetry).not.toHaveBeenCalled();
  });

  const pinnedWebhook = {
    id: 'webhook-dispatch', tenantId: 'tenant-a', searchId: 'search-1', taskId: 'task-1', personId: 'person-1',
    attemptCount: 1, maxAttempts: 3,
    request: {
      target: 'processor', tenantId: 'tenant-a',
      source: { type: 'recording', recordingId: 'recording-a', cameraId: 'camera-01', siteId: 'site-a' },
      delivery: { clientId: 'worker-a', version: 4, associationVersion: 3, endpointVersion: 'endpoint-v1' },
    },
  };
  const currentWebhook = {
    tenantId: 'tenant-a', serviceClientId: 'worker-a', connectorAgentId: 'agent-a', associationVersion: 3, aiDeliveryVersion: 4,
    aiDelivery: { mode: 'webhook', enabled: { topology: false, watchlist: false, forensics: true } },
  };

  it('sends pinned webhook and inbox jobs side by side without consulting a default processor', async () => {
    process.env.FORENSICS_AI_INBOX_ENABLED = 'true';
    process.env.FORENSICS_DISPATCH_TARGET = 'processor';
    const aiRequest = { requestId: 'inbox-request' };
    const inboxDispatch = { ...pinnedWebhook, id: 'inbox-dispatch', request: { target: 'ai_inbox', aiRequest } };
    outbox.claimDueDispatches.mockResolvedValueOnce([pinnedWebhook]).mockResolvedValueOnce([inboxDispatch]).mockResolvedValueOnce([]);
    processor.submitSearchTask.mockResolvedValueOnce({ externalJobId: 'processor-job' });
    const inbox = { submit: jest.fn(async () => ({ jobId: 'inbox-job' })) };
    const authority = { resolveRequestAssignment: jest.fn(async () => currentWebhook) };
    const worker = new ForensicsDispatchWorker(outbox as never, processorConfig as never, processor as never,
      store as never, inbox as never, authority as never);

    await worker.drainOnce();

    expect(outbox.claimDueDispatches).toHaveBeenCalledWith(1, ['processor', 'ai_inbox']);
    expect(authority.resolveRequestAssignment).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a', cameraRef: 'camera-01', scopeRef: 'site-a' }));
    expect(processorConfig.requireAssignedEndpoint).toHaveBeenCalledWith('tenant-a', 'worker-a', 'endpoint-v1');
    expect(processorConfig.acquireDeliveryLease).toHaveBeenCalledWith('tenant-a', 'worker-a', {
      routeVersion: 4, associationVersion: 3, endpointVersion: 'endpoint-v1',
    });
    expect(processorConfig.acquireDeliveryLease.mock.invocationCallOrder[0]).toBeLessThan(processor.submitSearchTask.mock.invocationCallOrder[0]);
    expect(processorConfig.releaseDeliveryLease.mock.invocationCallOrder[0]).toBeGreaterThan(processor.submitSearchTask.mock.invocationCallOrder[0]);
    expect(processorConfig.releaseDeliveryLease).toHaveBeenCalledWith('tenant-a', 'worker-a', 'lease-a');
    expect(processorConfig.resolveProcessorEndpointUrl).not.toHaveBeenCalled();
    const processorInput = processor.submitSearchTask.mock.calls[0][0];
    expect(processorInput.processorEndpointUrl).toBe('https://approved.example.com/search');
    expect(processorInput.deliveryLeaseExpiresAt).toEqual(expect.any(Number));
    expect(processorInput).not.toHaveProperty('delivery');
    expect(inbox.submit).toHaveBeenCalledWith(aiRequest);
  });

  it('releases a lease after a failed processor response and records acceptance ambiguity', async () => {
    outbox.claimDueDispatches.mockResolvedValueOnce([pinnedWebhook]).mockResolvedValueOnce([]);
    processor.submitSearchTask.mockRejectedValueOnce(new Error('HTTP delivery aborted at its deadline'));
    const authority = { resolveRequestAssignment: jest.fn(async () => currentWebhook) };
    const worker = new ForensicsDispatchWorker(outbox as never, processorConfig as never, processor as never,
      store as never, undefined, authority as never);
    await worker.drainOnce();
    expect(processorConfig.releaseDeliveryLease).toHaveBeenCalledWith('tenant-a', 'worker-a', 'lease-a');
    expect(outbox.markDead).toHaveBeenCalledWith(pinnedWebhook, 'processor_acceptance_unknown', expect.any(Function));
  });

  it('releases an expired acquired lease without starting or retrying a processor send', async () => {
    outbox.claimDueDispatches.mockResolvedValueOnce([pinnedWebhook]).mockResolvedValueOnce([]);
    processorConfig.acquireDeliveryLease.mockResolvedValueOnce({ id: 'lease-expired', expiresAt: Date.now() - 1 });
    const authority = { resolveRequestAssignment: jest.fn(async () => currentWebhook) };
    const worker = new ForensicsDispatchWorker(outbox as never, processorConfig as never, processor as never,
      store as never, undefined, authority as never);
    await worker.drainOnce();
    expect(processorConfig.releaseDeliveryLease).toHaveBeenCalledWith('tenant-a', 'worker-a', 'lease-expired');
    expect(processor.submitSearchTask).not.toHaveBeenCalled();
    expect(outbox.markRetry).not.toHaveBeenCalled();
    expect(outbox.markDead).toHaveBeenCalledWith(pinnedWebhook, expect.stringContaining('lease expired'), expect.any(Function));
  });

  it.each([
    { ...currentWebhook, serviceClientId: 'worker-b' },
    { ...currentWebhook, aiDeliveryVersion: 5 },
    { ...currentWebhook, aiDelivery: { ...currentWebhook.aiDelivery, enabled: { ...currentWebhook.aiDelivery.enabled, forensics: false } } },
  ])('refuses a changed pinned route before selecting or sending a processor request', async (route) => {
    outbox.claimDueDispatches.mockResolvedValueOnce([pinnedWebhook]).mockResolvedValueOnce([]);
    const authority = { resolveRequestAssignment: jest.fn(async () => route) };
    const worker = new ForensicsDispatchWorker(outbox as never, processorConfig as never, processor as never,
      store as never, undefined, authority as never);
    await worker.drainOnce();
    expect(processorConfig.resolveProcessorEndpointUrl).not.toHaveBeenCalled();
    expect(processorConfig.requireAssignedEndpoint).not.toHaveBeenCalled();
    expect(processor.submitSearchTask).not.toHaveBeenCalled();
    expect(outbox.markDead).toHaveBeenCalledWith(pinnedWebhook, expect.stringContaining('delivery route'), expect.any(Function));
    expect(outbox.markRetry).not.toHaveBeenCalled();
  });

  it('rechecks cancellation after endpoint resolution and before submission', async () => {
    const record = { id: 'dispatch-cancelled', tenantId: 'tenant-a', searchId: 'search-1', taskId: 'task-1',
      attemptCount: 1, maxAttempts: 3, request: { target: 'processor' } };
    outbox.claimDueDispatches.mockResolvedValueOnce([record]).mockResolvedValueOnce([]);
    outbox.isDispatchCurrent.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await new ForensicsDispatchWorker(outbox as never, processorConfig as never, processor as never, store as never).drainOnce();
    expect(processor.submitSearchTask).not.toHaveBeenCalled();
  });

  it.each(['completed', 'cancelled', 'failed', 'timed_out'] as const)('preserves %s when a late dispatch ACK or failure reaches the locked search mutation', async (terminal) => {
    await store.updateSearch('tenant-a', 'search-1', current => current);
    const record = { id: 'dispatch-race', tenantId: 'tenant-a', searchId: 'search-1', taskId: 'task-1', personId: 'person-1',
      attemptCount: 1, maxAttempts: 3, request: { target: 'processor' } };
    const terminalCommit = async () => {
      requireCurrentSearch().tasks[0].internalStatus = terminal;
      requireCurrentSearch().tasks[0].status = terminal === 'completed' ? 'done' : 'error';
      return record;
    };
    outbox.claimDueDispatches.mockResolvedValueOnce([record]).mockResolvedValueOnce([]);
    outbox.markAccepted.mockImplementationOnce(terminalCommit);
    processor.submitSearchTask.mockResolvedValueOnce({ accepted: true });
    const worker = new ForensicsDispatchWorker(outbox as never, processorConfig as never, processor as never, store as never);
    await worker.drainOnce();
    expect(requireCurrentSearch().tasks[0].internalStatus).toBe(terminal);
    const immutable = JSON.stringify(requireCurrentSearch());
    outbox.claimDueDispatches.mockResolvedValueOnce([{ ...record, attemptCount: 4 }]).mockResolvedValueOnce([]);
    outbox.markDead.mockImplementationOnce(terminalCommit);
    await worker.drainOnce();
    expect(JSON.stringify(requireCurrentSearch())).toBe(immutable);
  });

  it('marks accepted dispatches running only after the processor accepts them', async () => {
    const worker = new ForensicsDispatchWorker(
      outbox as never,
      processorConfig as never,
      processor as never,
      store as never,
    );

    outbox.claimDueDispatches.mockResolvedValueOnce([
      {
        id: 'dispatch-1',
        tenantId: 'tenant-a',
        searchId: 'search-1',
        taskId: 'task-1',
        personId: 'person-1',
        status: 'processing',
        attemptCount: 1,
        maxAttempts: 3,
        createdAt: '2026-04-09T00:00:00.000Z',
        updatedAt: '2026-04-09T00:00:00.000Z',
        nextAttemptAt: Date.now(),
        request: {
          target: 'processor',
          searchId: 'search-1',
          taskId: 'task-1',
          tenantId: 'tenant-a',
          callbackUrl: 'https://hub.example.com/ingest-api/api/forensics/callbacks/search-results',
          source: {
            type: 'approvedUrl',
            url: 'https://allowed.example.com/video.mp4',
          },
          person: {
            personId: 'person-1',
            personName: 'Person 1',
            faceUrl: 'https://allowed.example.com/face.jpg',
          },
        },
      },
    ]);
    outbox.claimDueDispatches.mockResolvedValueOnce([]);
    processor.submitSearchTask.mockResolvedValueOnce({
      accepted: true,
      externalJobId: 'job-1',
    });

    await worker.drainOnce();

    expect(processor.submitSearchTask).toHaveBeenCalledTimes(1);
    expect(outbox.markAccepted).toHaveBeenCalledTimes(1);
    expect(store.updateSearch).toHaveBeenCalledTimes(1);
    const search = requireCurrentSearch();
    expect(search.tasks[0].status).toBe('queued');
    expect(search.tasks[0].internalStatus).toBe('submitted');
    expect(search.tasks[0].processorJobId).toBe('job-1');
  });

  it('holds an ambiguous processor response without retrying', async () => {
    const worker = new ForensicsDispatchWorker(
      outbox as never,
      processorConfig as never,
      processor as never,
      store as never,
    );

    outbox.claimDueDispatches.mockResolvedValueOnce([
      {
        id: 'dispatch-2',
        tenantId: 'tenant-a',
        searchId: 'search-1',
        taskId: 'task-1',
        personId: 'person-1',
        status: 'processing',
        attemptCount: 1,
        maxAttempts: 3,
        createdAt: '2026-04-09T00:00:00.000Z',
        updatedAt: '2026-04-09T00:00:00.000Z',
        nextAttemptAt: Date.now(),
        request: {
          target: 'processor',
          searchId: 'search-1',
          taskId: 'task-1',
          tenantId: 'tenant-a',
          callbackUrl: 'https://hub.example.com/ingest-api/api/forensics/callbacks/search-results',
          source: {
            type: 'approvedUrl',
            url: 'https://allowed.example.com/video.mp4',
          },
          person: {
            personId: 'person-1',
            personName: 'Person 1',
            faceUrl: 'https://allowed.example.com/face.jpg',
          },
        },
      },
    ]);
    outbox.claimDueDispatches.mockResolvedValueOnce([]);
    processor.submitSearchTask.mockRejectedValueOnce(new Error('processor unavailable'));

    await worker.drainOnce();

    expect(processor.submitSearchTask).toHaveBeenCalledTimes(1);
    expect(outbox.markRetry).not.toHaveBeenCalled();
    expect(outbox.markDead).toHaveBeenCalledWith(expect.anything(), 'processor_acceptance_unknown', expect.any(Function));
    expect(requireCurrentSearch().tasks[0].errorDetail?.retryable).toBe(false);
  });

  it('marks submitted tasks timed out when callbacks never arrive before the timeout window', async () => {
    process.env.FORENSICS_TASK_TIMEOUT_MS = '1000';
    const worker = new ForensicsDispatchWorker(
      outbox as never,
      processorConfig as never,
      processor as never,
      store as never,
    );

    currentSearch = {
      id: 'search-1',
      tenantId: 'tenant-a',
      status: 'queued' as const,
      createdAt: '2026-04-09T00:00:00.000Z',
      updatedAt: '2026-04-09T00:00:00.000Z',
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
      tasks: [
        {
          taskId: 'task-1',
          personId: 'person-1',
          personName: 'Person 1',
          status: 'queued' as const,
          internalStatus: 'submitted' as const,
          acceptedAt: '2026-04-09T00:00:00.000Z',
          submittedAt: '2026-04-09T00:00:00.000Z',
          updatedAt: '2026-04-09T00:00:00.000Z',
          processorJobId: 'job-1',
        },
      ],
      results: [],
      errors: [],
    };
    outbox.claimDueDispatches.mockResolvedValueOnce([]);
    store.findTimedOutTasks.mockResolvedValueOnce([
      {
        tenantId: 'tenant-a',
        searchId: 'search-1',
        taskId: 'task-1',
      },
    ]);

    await worker.drainOnce();

    expect(store.findTimedOutTasks).toHaveBeenCalledTimes(1);
    const search = requireCurrentSearch();
    expect(search.tasks[0].internalStatus).toBe('timed_out');
    expect(search.tasks[0].status).toBe('error');
    expect(search.tasks[0].timedOutAt).toBeDefined();
    expect(search.errors[0]?.message).toBe('processor callback timed out');
  });

  it('continues timeout sweeps while processor integration is disabled', async () => {
    processor.isEnabled.mockReturnValueOnce(false);
    store.findTimedOutTasks.mockResolvedValueOnce([]);
    const worker = new ForensicsDispatchWorker(outbox as never, processorConfig as never, processor as never, store as never);

    await worker.drainOnce();

    expect(store.findTimedOutTasks).toHaveBeenCalledTimes(1);
    expect(outbox.claimDueDispatches).not.toHaveBeenCalled();
  });

  it('does not claim dispatches while processor integration is disabled', async () => {
    processor.isEnabled.mockReturnValueOnce(false);
    const worker = new ForensicsDispatchWorker(
      outbox as never,
      processorConfig as never,
      processor as never,
      store as never,
    );

    const processed = await worker.drainOnce();

    expect(processed).toBe(0);
    expect(outbox.claimDueDispatches).not.toHaveBeenCalled();
    expect(processor.submitSearchTask).not.toHaveBeenCalled();
  });
});
