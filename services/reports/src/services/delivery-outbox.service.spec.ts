import { DeliveryOutboxService } from './delivery-outbox.service';
import { DeliveryAttemptSchema } from '../models/delivery-attempt.model';
import { DeliveryJobSchema } from '../models/delivery-job.model';
import { ReportDeliveryEventSchema } from '../models/report-delivery-event.model';

type ModelRecord = Record<string, unknown>;

function execResult<T>(value: T) {
  return { exec: jest.fn(async () => value) };
}

function createHarness() {
  const createdJobs: ModelRecord[] = [];
  const createdAttempts: ModelRecord[] = [];
  const createdEvents: ModelRecord[] = [];
  const jobModel = {
    create: jest.fn(async (row: ModelRecord) => {
      const record = {
        _id: `job-${createdJobs.length + 1}`,
        ...row,
        toObject() {
          return { ...this };
        },
      };
      createdJobs.push(record);
      return record;
    }),
    findOne: jest.fn(() => execResult<ModelRecord | null>(null)),
    find: jest.fn(() => execResult<ModelRecord[]>([])),
    findOneAndUpdate: jest.fn(
      (query?: ModelRecord, update?: ModelRecord, options?: ModelRecord) => {
        void query;
        void update;
        void options;
        return execResult<ModelRecord | null>(null);
      },
    ),
    updateOne: jest.fn(() => execResult({ matchedCount: 1, modifiedCount: 1 })),
    updateMany: jest.fn(() => execResult({ matchedCount: 1, modifiedCount: 1 })),
    countDocuments: jest.fn((query?: ModelRecord) => {
      void query;
      return execResult(0);
    }),
  };
  const eventModel = {
    create: jest.fn(async (row: ModelRecord) => {
      createdEvents.push(row);
      return row;
    }),
    findOne: jest.fn(() => execResult<ModelRecord | null>(null)),
    findOneAndUpdate: jest.fn(() => execResult<ModelRecord | null>(null)),
    updateOne: jest.fn(() => execResult({ matchedCount: 1, modifiedCount: 1 })),
    updateMany: jest.fn(() => execResult({ matchedCount: 0, modifiedCount: 0 })),
  };
  const attemptModel = {
    create: jest.fn(async (row: ModelRecord) => {
      createdAttempts.push(row);
      return row;
    }),
    updateOne: jest.fn(() => execResult({ matchedCount: 1, modifiedCount: 1 })),
  };
  return {
    attemptModel,
    createdAttempts,
    createdJobs,
    createdEvents,
    eventModel,
    jobModel,
    service: new DeliveryOutboxService(
      jobModel as never,
      attemptModel as never,
      eventModel as never,
    ),
  };
}

function claimedJob(overrides: ModelRecord = {}) {
  const createdAt = new Date('2026-07-04T08:00:00.000Z');
  return {
    _id: 'job-1',
    tenantId: 'tenant-a',
    sourceDomain: 'reports',
    sourceId: 'report-1',
    recipientHash: 'sha256:recipient',
    recipientMasked: 'o***s@example.com',
    correlationId: 'report-1',
    requesterHash: 'sha256:requester',
    requesterMasked: 'a***n@example.com',
    channel: 'email',
    provider: 'smtp',
    status: 'sending',
    idempotencyKey: 'sha256:storage-key',
    providerRequestKey: 'veyviz-provider-key',
    providerAcceptanceState: 'pending',
    payload: { to: 'ops@example.com', subject: 'Report' },
    payloadSummary: { hasSubject: true },
    attemptCount: 1,
    maxAttempts: 3,
    claimToken: 'claim-token',
    claimedAt: createdAt,
    claimExpiresAt: new Date('2026-07-04T08:00:30.000Z'),
    retryAfter: createdAt,
    expiresAt: new Date('2026-12-31T08:00:00.000Z'),
    createdAt,
    updatedAt: createdAt,
    ...overrides,
  };
}

describe('Reports DeliveryOutboxService durable worker', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('defines named claim, uniqueness, and 180-day TTL indexes', () => {
    expect(DeliveryJobSchema.indexes()).toEqual(
      expect.arrayContaining([
        [
          { tenantId: 1, idempotencyKey: 1 },
          expect.objectContaining({
            name: 'delivery_job_tenant_idempotency_unique',
            unique: true,
          }),
        ],
        [
          { expiresAt: 1 },
          expect.objectContaining({
            name: 'delivery_job_expires_ttl',
            expireAfterSeconds: 0,
          }),
        ],
        [
          { channel: 1, provider: 1, status: 1, retryAfter: 1, createdAt: 1 },
          expect.objectContaining({ name: 'delivery_job_provider_due_claim' }),
        ],
      ]),
    );
    // claimDueJob carries no tenantId, so the claim index must not be tenant-prefixed,
    // and its key order must match the {retryAfter, createdAt} sort.
    const providerClaim = DeliveryJobSchema.indexes().find(
      ([, options]) =>
        (options as { name?: string } | undefined)?.name === 'delivery_job_provider_due_claim',
    );
    expect(Object.keys(providerClaim?.[0] ?? {})).toEqual([
      'channel',
      'provider',
      'status',
      'retryAfter',
      'createdAt',
    ]);
    expect(ReportDeliveryEventSchema.indexes()).toEqual(
      expect.arrayContaining([
        [
          { tenantId: 1, eventId: 1 },
          expect.objectContaining({
            name: 'report_delivery_event_tenant_event_unique',
            unique: true,
          }),
        ],
        [
          { expiresAt: 1 },
          expect.objectContaining({
            name: 'report_delivery_event_expires_ttl',
            expireAfterSeconds: 0,
          }),
        ],
      ]),
    );
    expect(DeliveryAttemptSchema.indexes()).toEqual(
      expect.arrayContaining([
        [
          { expiresAt: 1 },
          expect.objectContaining({
            name: 'delivery_attempt_expires_ttl',
            expireAfterSeconds: 0,
          }),
        ],
      ]),
    );
  });

  it('reads tenant-aggregate durable delivery metrics from Mongo', async () => {
    const { service, jobModel } = createHarness();
    const counts: Record<string, number> = {
      queued: 1,
      sending: 0,
      sent: 5,
      failed: 1,
      retry_scheduled: 2,
      retry_dead: 1,
    };
    jobModel.countDocuments.mockImplementation((query: ModelRecord = {}) => {
      if (typeof query.status === 'string') return execResult(counts[query.status] ?? 0);
      if (query.providerAcceptanceState === 'indeterminate') return execResult(0);
      return execResult(2);
    });

    await expect(service.readRuntimeMetrics(new Date('2026-07-10T08:00:00.000Z'))).resolves.toEqual(
      {
        statusCounts: counts,
        due: 2,
        indeterminate: 0,
      },
    );
  });

  it('enqueues without provider I/O and expires exactly 180 days after creation', async () => {
    const { jobModel, service } = createHarness();
    const now = new Date('2026-07-04T08:00:00.000Z');
    const adapter = {
      channel: 'email' as const,
      provider: 'smtp' as const,
      send: jest.fn(async () => ({ providerMessageId: 'smtp-1' })),
    };

    const result = await service.enqueueAndSend(
      {
        tenantId: 'tenant-a',
        sourceDomain: 'reports',
        sourceId: 'report-1',
        recipient: 'Ops@example.com',
        channel: 'email',
        provider: 'smtp',
        idempotencyKey: 'tenant-a:reports:report-1:email:ops@example.com',
        correlationId: 'correlation-1',
        requester: 'admin@example.com',
        payload: { to: 'Ops@example.com', subject: 'Report' },
      },
      adapter,
      now,
    );

    expect(result).toMatchObject({
      status: 'queued',
      attemptCount: 0,
      recipientMasked: 'o***s@example.com',
      correlationId: 'correlation-1',
      requesterHash: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
      requesterMasked: 'a***n@example.com',
      expiresAt: new Date('2026-12-31T08:00:00.000Z'),
    });
    expect(adapter.send).not.toHaveBeenCalled();
    const persisted = jobModel.create.mock.calls[0][0];
    expect(persisted.idempotencyKey).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(persisted.idempotencyKey).not.toContain('ops@example.com');
    expect(persisted.providerRequestKey).toMatch(/^veyviz-[a-f0-9]{64}$/);
    expect(persisted).not.toHaveProperty('deliveryState');
  });

  it('atomically claims due work, records acceptance, and prunes the payload', async () => {
    const { attemptModel, createdAttempts, jobModel, service } = createHarness();
    const now = new Date('2026-07-04T08:00:00.000Z');
    const job = claimedJob();
    const adapter = {
      channel: 'email' as const,
      provider: 'smtp' as const,
      send: jest.fn(async () => ({ providerMessageId: 'smtp-accepted-1' })),
    };
    service.registerAdapter(adapter);
    jobModel.findOneAndUpdate
      .mockReturnValueOnce(execResult(null))
      .mockReturnValueOnce(execResult(job))
      .mockReturnValueOnce(execResult(null));

    const result = await service.processDueJobs(now);

    expect(result).toEqual({ processed: 1 });
    expect(adapter.send).toHaveBeenCalledWith(job.payload, {
      tenantId: job.tenantId, sourceDomain: job.sourceDomain,
      sourceId: job.sourceId, recipientHash: job.recipientHash,
    });
    expect(jobModel.findOneAndUpdate.mock.calls[1][0]).toEqual(
      expect.objectContaining({
        channel: 'email',
        provider: 'smtp',
        status: { $in: ['queued', 'retry_scheduled'] },
        retryAfter: { $lte: now },
      }),
    );
    expect(createdAttempts[0]).toMatchObject({
      status: 'sending',
      attemptNumber: 1,
      providerAcceptanceState: 'pending',
      providerRequestKey: 'veyviz-provider-key',
      expiresAt: new Date('2026-12-31T08:00:00.000Z'),
    });
    expect(attemptModel.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({ deliveryJobId: 'job-1', attemptNumber: 1 }),
      expect.objectContaining({
        $set: expect.objectContaining({
          status: 'sent',
          providerMessageId: 'smtp-accepted-1',
          providerAcceptanceState: 'accepted',
        }),
      }),
    );
    expect(jobModel.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({
        _id: 'job-1',
        claimToken: 'claim-token',
        status: 'sending',
      }),
      expect.objectContaining({
        $set: expect.objectContaining({
          status: 'sent',
          providerAcceptanceState: 'accepted',
          deliveryState: 'accepted',
        }),
        $unset: expect.objectContaining({ payload: '' }),
      }),
    );
  });

  it('does not retry when provider acceptance persistence fails', async () => {
    const { attemptModel, jobModel, service } = createHarness();
    const now = new Date('2026-07-04T08:00:00.000Z');
    const job = claimedJob();
    const adapter = {
      channel: 'email' as const,
      provider: 'smtp' as const,
      send: jest.fn(async () => ({ providerMessageId: 'smtp-accepted-1' })),
    };
    service.registerAdapter(adapter);
    jobModel.findOneAndUpdate
      .mockReturnValueOnce(execResult(null))
      .mockReturnValueOnce(execResult(job))
      .mockReturnValueOnce(execResult(null));
    attemptModel.updateOne.mockReturnValueOnce({
      exec: jest.fn(async () => {
        throw new Error('database unavailable after provider acceptance');
      }),
    });
    const loggerError = jest
      .spyOn(
        (service as unknown as { logger: { error: (message: string) => void } }).logger,
        'error',
      )
      .mockImplementation(() => undefined);

    await service.processDueJobs(now);

    expect(adapter.send).toHaveBeenCalledTimes(1);
    expect(jobModel.updateOne).not.toHaveBeenCalled();
    expect(attemptModel.updateOne).toHaveBeenCalledTimes(1);
    expect(loggerError).toHaveBeenCalledWith(
      expect.stringContaining('acceptance persistence failed'),
    );
  });

  it('schedules bounded exponential retry and keeps the retry payload', async () => {
    const { jobModel, service } = createHarness();
    const now = new Date('2026-07-04T08:00:00.000Z');
    const job = claimedJob();
    const adapter = {
      channel: 'email' as const,
      provider: 'smtp' as const,
      send: jest.fn(async () => {
        throw new Error('smtp temporary outage with apiKey=secret-value');
      }),
    };
    service.registerAdapter(adapter);
    jobModel.findOneAndUpdate
      .mockReturnValueOnce(execResult(null))
      .mockReturnValueOnce(execResult(job))
      .mockReturnValueOnce(execResult(null));

    await service.processDueJobs(now);

    expect(jobModel.updateOne).toHaveBeenLastCalledWith(
      expect.objectContaining({ _id: 'job-1', claimToken: 'claim-token' }),
      expect.objectContaining({
        $set: expect.objectContaining({
          status: 'retry_scheduled',
          retryAfter: new Date('2026-07-04T08:00:30.000Z'),
          failureReason: expect.not.stringContaining('secret-value'),
          pendingLifecycleEvent: expect.objectContaining({
            eventType: 'reports.delivery.retrying.v1',
            outcome: 'retrying',
            semantics: expect.stringContaining('retry is scheduled'),
          }),
        }),
        $unset: expect.not.objectContaining({ payload: '' }),
      }),
    );
  });

  it('moves exhausted failures to retry_dead and prunes heavy payloads', async () => {
    const { jobModel, service } = createHarness();
    const now = new Date('2026-07-04T08:00:00.000Z');
    const job = claimedJob({ attemptCount: 3, maxAttempts: 3 });
    const adapter = {
      channel: 'email' as const,
      provider: 'smtp' as const,
      send: jest.fn(async () => {
        throw new Error('smtp timeout');
      }),
    };
    service.registerAdapter(adapter);
    jobModel.findOneAndUpdate
      .mockReturnValueOnce(execResult(null))
      .mockReturnValueOnce(execResult(job))
      .mockReturnValueOnce(execResult(null));

    await service.processDueJobs(now);

    expect(jobModel.updateOne).toHaveBeenLastCalledWith(
      expect.objectContaining({ _id: 'job-1' }),
      expect.objectContaining({
        $set: expect.objectContaining({
          status: 'retry_dead',
          failedAt: now,
          pendingLifecycleEvent: expect.objectContaining({
            eventType: 'reports.delivery.failed.v1',
            outcome: 'failed',
            semantics: expect.stringContaining('no further automatic retry'),
          }),
        }),
        $unset: expect.objectContaining({ payload: '' }),
      }),
    );
  });

  it('marks a stale non-idempotent provider claim indeterminate without blind retry', async () => {
    const { attemptModel, jobModel, service } = createHarness();
    const now = new Date('2026-07-04T08:01:00.000Z');
    const stale = claimedJob();
    const adapter = {
      channel: 'email' as const,
      provider: 'smtp' as const,
      send: jest.fn(),
    };
    service.registerAdapter(adapter);
    jobModel.findOneAndUpdate
      .mockReturnValueOnce(execResult(stale))
      .mockReturnValueOnce(execResult(null))
      .mockReturnValueOnce(execResult(null));

    await service.processDueJobs(now);

    expect(jobModel.findOneAndUpdate.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        $set: expect.objectContaining({
          status: 'retry_dead',
          lastProviderStatus: 'indeterminate',
          providerAcceptanceState: 'indeterminate',
        }),
        $unset: expect.objectContaining({ payload: '' }),
      }),
    );
    expect(attemptModel.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({
        deliveryJobId: 'job-1',
        claimToken: 'claim-token',
      }),
      expect.objectContaining({
        $set: expect.objectContaining({
          providerAcceptanceState: 'indeterminate',
        }),
      }),
    );
    expect(adapter.send).not.toHaveBeenCalled();
  });

  it('requeues a stale claim only when the adapter declares provider idempotency', async () => {
    const { jobModel, service } = createHarness();
    const now = new Date('2026-07-04T08:01:00.000Z');
    const stale = claimedJob();
    const adapter = {
      channel: 'email' as const,
      provider: 'smtp' as const,
      supportsProviderIdempotency: true,
      send: jest.fn(),
      sendWithIdempotencyKey: jest.fn(),
    };
    service.registerAdapter(adapter);
    jobModel.findOneAndUpdate
      .mockReturnValueOnce(execResult(stale))
      .mockReturnValueOnce(execResult(null))
      .mockReturnValueOnce(execResult(null));

    await service.processDueJobs(now);

    expect(jobModel.findOneAndUpdate.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        $set: expect.objectContaining({
          status: 'retry_scheduled',
          retryAfter: now,
          providerAcceptanceState: 'not_started',
        }),
      }),
    );
  });

  it('tenant-scoped retry queues work and excludes indeterminate jobs', async () => {
    const { jobModel, service } = createHarness();
    const retryAfter = new Date('2026-07-04T08:05:00.000Z');

    await service.retryForTenant({
      tenantId: 'tenant-a',
      sourceDomain: 'reports',
      sourceId: 'report-1',
      retryAfter,
    });

    expect(jobModel.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        sourceDomain: 'reports',
        sourceId: 'report-1',
        providerAcceptanceState: { $ne: 'indeterminate' },
        payload: { $exists: true },
      }),
      expect.objectContaining({
        $set: expect.objectContaining({
          status: 'queued',
          retryAfter,
        }),
      }),
    );
  });

  it('explicit resend queues work for the worker instead of calling the provider', async () => {
    const { jobModel, service } = createHarness();
    const now = new Date('2026-07-04T08:10:00.000Z');
    const job = claimedJob({ status: 'retry_scheduled', attemptCount: 1 });
    jobModel.findOne.mockReturnValueOnce(execResult(job));
    const adapter = {
      channel: 'email' as const,
      provider: 'smtp' as const,
      send: jest.fn(),
    };

    const result = await service.resendForTenant(
      { tenantId: 'tenant-a', deliveryJobId: 'job-1' },
      adapter,
      now,
    );

    expect(result).toMatchObject({ status: 'queued' });
    expect(adapter.send).not.toHaveBeenCalled();
    expect(jobModel.updateOne).toHaveBeenCalledWith(
      { _id: 'job-1', tenantId: 'tenant-a' },
      expect.objectContaining({
        $set: expect.objectContaining({ status: 'queued', retryAfter: now }),
      }),
    );
  });

  it('persists a tenant-scoped safe lifecycle event and clears its durable marker', async () => {
    const { createdEvents, jobModel, service } = createHarness();
    const occurredAt = new Date('2026-07-04T08:00:00.000Z');
    jobModel.findOne.mockReturnValueOnce(
      execResult(
        claimedJob({
          status: 'sent',
          payload: undefined,
          pendingLifecycleEvent: {
            eventId: 'event-1',
            eventType: 'reports.delivery.accepted.v1',
            outcome: 'accepted',
            occurredAt,
            attemptNumber: 1,
            providerAcceptanceState: 'accepted',
            semantics:
              'Provider accepted the message for processing; recipient delivery is not confirmed',
          },
        }),
      ),
    );

    await (
      service as unknown as { flushLifecycleEvent: (deliveryJobId: string) => Promise<void> }
    ).flushLifecycleEvent('job-1');

    expect(createdEvents[0]).toMatchObject({
      eventId: 'event-1',
      eventType: 'reports.delivery.accepted.v1',
      outcome: 'accepted',
      tenantId: 'tenant-a',
      deliveryJobId: 'job-1',
      sourceId: 'report-1',
      correlationId: 'report-1',
      requesterHash: 'sha256:requester',
      requesterMasked: 'a***n@example.com',
      recipientMasked: 'o***s@example.com',
      providerAcceptanceState: 'accepted',
      semantics: expect.stringContaining('recipient delivery is not confirmed'),
    });
    expect(JSON.stringify(createdEvents[0])).not.toContain('ops@example.com');
    expect(jobModel.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        'pendingLifecycleEvent.eventId': 'event-1',
      }),
      { $unset: { pendingLifecycleEvent: '' } },
    );
  });
  it('releases expired lifecycle claims and atomically claims due facts with opaque tokens', async () => {
    const { eventModel, service } = createHarness();
    const now = new Date('2026-07-17T10:00:00.000Z');
    let claimCalls = 0;
    (eventModel.findOneAndUpdate as jest.Mock).mockImplementation(
      (_query: ModelRecord, update: { $set?: ModelRecord }) => {
        claimCalls += 1;
        if (claimCalls > 1) return execResult(null);
        return execResult({
          _id: 'fact-1',
          tenantId: 'tenant-a',
          eventId: 'event-1',
          eventType: 'reports.delivery.accepted.v1',
          deliveryJobId: 'delivery-1',
          requesterHash: 'sha256:requester-a',
          occurredAt: new Date('2026-07-17T09:59:00.000Z'),
          claimToken: update.$set?.claimToken,
        });
      },
    );

    const facts = await service.claimLifecycleFacts(25, now);

    expect(eventModel.updateMany).toHaveBeenCalledWith(
      { status: 'claimed', claimExpiresAt: { $lte: now } },
      {
        $set: {
          status: 'pending',
          nextAttemptAt: now,
          lastError: 'mobile notification claim lease expired',
        },
        $unset: { claimToken: '', claimedAt: '', claimExpiresAt: '' },
      },
    );
    expect(facts).toEqual([
      {
        claimId: 'fact-1',
        claimToken: expect.stringMatching(/^[0-9a-f-]{36}$/),
        tenantId: 'tenant-a',
        eventId: 'event-1',
        eventType: 'reports.delivery.accepted.v1',
        deliveryJobId: 'delivery-1',
        requesterHash: 'sha256:requester-a',
        occurredAt: new Date('2026-07-17T09:59:00.000Z'),
      },
    ]);
    const claimUpdate = (eventModel.findOneAndUpdate as jest.Mock).mock.calls[0][1] as {
      $set: { claimToken: string; claimExpiresAt: Date };
    };
    expect(facts[0].claimToken).toBe(claimUpdate.$set.claimToken);
    expect(claimUpdate.$set.claimExpiresAt).toEqual(new Date('2026-07-17T10:01:00.000Z'));
  });

  it('acknowledges only the tenant-scoped active lifecycle claim token', async () => {
    const { eventModel, service } = createHarness();
    (eventModel.updateOne as jest.Mock).mockImplementation((query: ModelRecord) =>
      execResult({
        matchedCount: query.claimToken === 'active-token' ? 1 : 0,
        modifiedCount: query.claimToken === 'active-token' ? 1 : 0,
      }),
    );

    await expect(
      service.acknowledgeLifecycleFact({
        tenantId: 'tenant-a',
        claimId: 'fact-1',
        claimToken: 'stale-token',
      }),
    ).resolves.toEqual({ matchedCount: 0, modifiedCount: 0 });
    await expect(
      service.acknowledgeLifecycleFact({
        tenantId: 'tenant-a',
        claimId: 'fact-1',
        claimToken: 'active-token',
      }),
    ).resolves.toEqual({ matchedCount: 1, modifiedCount: 1 });

    expect((eventModel.updateOne as jest.Mock).mock.calls[0][0]).toEqual({
      _id: 'fact-1',
      tenantId: 'tenant-a',
      status: 'claimed',
      claimToken: 'stale-token',
    });
    expect((eventModel.updateOne as jest.Mock).mock.calls[1][1]).toEqual({
      $set: { status: 'published', publishedAt: expect.any(Date) },
      $unset: { claimToken: '', claimedAt: '', claimExpiresAt: '', lastError: '' },
    });
  });
  it('rejects a stale failure token and safely schedules an active claim for retry', async () => {
    const { eventModel, service } = createHarness();
    const now = new Date('2026-07-17T10:00:00.000Z');
    (eventModel.findOne as jest.Mock).mockImplementation((query: ModelRecord) =>
      execResult(
        query.claimToken === 'active-token'
          ? {
              _id: 'fact-1',
              tenantId: 'tenant-a',
              status: 'claimed',
              claimToken: 'active-token',
              attemptCount: 2,
              maxAttempts: 8,
            }
          : null,
      ),
    );

    await expect(
      service.failLifecycleFact({
        tenantId: 'tenant-a',
        claimId: 'fact-1',
        claimToken: 'stale-token',
        reason: 'stale consumer failure',
        now,
      }),
    ).resolves.toEqual({ failed: false });
    expect(eventModel.updateOne).not.toHaveBeenCalled();

    await expect(
      service.failLifecycleFact({
        tenantId: 'tenant-a',
        claimId: 'fact-1',
        claimToken: 'active-token',
        reason: 'temporary inbox outage with apiKey=secret-value',
        now,
      }),
    ).resolves.toEqual({ failed: true, terminal: false });
    expect(eventModel.updateOne).toHaveBeenCalledWith(
      {
        _id: 'fact-1',
        tenantId: 'tenant-a',
        status: 'claimed',
        claimToken: 'active-token',
      },
      {
        $set: {
          status: 'pending',
          nextAttemptAt: new Date('2026-07-17T10:00:05.000Z'),
          lastError: expect.not.stringContaining('secret-value'),
        },
        $unset: { claimToken: '', claimedAt: '', claimExpiresAt: '' },
      },
    );
  });

  it('dead-letters a lifecycle fact after its final claimed attempt', async () => {
    const { eventModel, service } = createHarness();
    eventModel.findOne.mockReturnValueOnce(
      execResult({
        _id: 'fact-1',
        tenantId: 'tenant-a',
        status: 'claimed',
        claimToken: 'active-token',
        attemptCount: 8,
        maxAttempts: 8,
      }),
    );

    await expect(
      service.failLifecycleFact({
        tenantId: 'tenant-a',
        claimId: 'fact-1',
        claimToken: 'active-token',
        reason: 'permanent projection failure',
      }),
    ).resolves.toEqual({ failed: true, terminal: true });
    expect(eventModel.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({ claimToken: 'active-token' }),
      expect.objectContaining({
        $set: {
          status: 'failed',
          lastError: 'permanent projection failure',
        },
      }),
    );
  });
  it('delivery proof never returns retry payload or raw idempotency material', async () => {
    const { jobModel, service } = createHarness();
    jobModel.find.mockReturnValueOnce(
      execResult([
        claimedJob({
          status: 'retry_dead',
          failureReason: 'failed for +15550001111 apiKey=private-value',
        }),
      ]),
    );

    const result = await service.listForTenant({
      tenantId: 'tenant-a',
      sourceDomain: 'reports',
      sourceId: 'report-1',
    });

    expect(result[0]).not.toHaveProperty('payload');
    expect(result[0]).not.toHaveProperty('idempotencyKey');
    expect(result[0]).not.toHaveProperty('providerRequestKey');
    expect(result[0].failureReason).not.toContain('private-value');
    expect(result[0].failureReason).not.toContain('+15550001111');
  });

  it('does not downgrade read when a delivered callback arrives out of order', async () => {
    const { jobModel, service } = createHarness();
    const readAt = new Date('2026-07-04T09:05:00.000Z');
    jobModel.findOneAndUpdate.mockReturnValueOnce(execResult(null));
    jobModel.findOne.mockReturnValueOnce(
      execResult(
        claimedJob({
          status: 'sent',
          providerMessageId: 'provider-1',
          deliveryState: 'read',
          providerCallbackState: 'read',
          providerCallbackAuthenticated: true,
          providerCallbackKeyId: 'key-1',
          providerReadAt: readAt,
          providerDeliveredAt: readAt,
        }),
      ),
    );

    const proof = await service.recordAuthenticatedProviderCallback({
      tenantId: 'tenant-a',
      providerMessageId: 'provider-1',
      state: 'delivered',
      occurredAt: new Date('2026-07-04T09:00:00.000Z'),
      callbackKeyId: 'key-1',
    });

    expect(proof.state).toBe('read');
    expect(jobModel.findOneAndUpdate.mock.calls[0][0]).toEqual(
      expect.objectContaining({ providerCallbackState: { $ne: 'read' } }),
    );
  });

  it.each(['delivered', 'read'] as const)(
    'does not move %s callback evidence backwards',
    async (state) => {
      const { jobModel, service } = createHarness();
      const currentAt = new Date('2026-07-04T09:10:00.000Z');
      jobModel.findOneAndUpdate.mockReturnValueOnce(execResult(null));
      jobModel.findOne.mockReturnValueOnce(
        execResult(
          claimedJob({
            status: 'sent',
            providerMessageId: 'provider-1',
            deliveryState: state,
            providerCallbackState: state,
            providerCallbackAuthenticated: true,
            providerCallbackKeyId: 'key-1',
            providerDeliveredAt: currentAt,
            ...(state === 'read' ? { providerReadAt: currentAt } : {}),
          }),
        ),
      );

      const proof = await service.recordAuthenticatedProviderCallback({
        tenantId: 'tenant-a',
        providerMessageId: 'provider-1',
        state,
        occurredAt: new Date('2026-07-04T09:00:00.000Z'),
        callbackKeyId: 'key-1',
      });

      expect(proof.state).toBe(state);
      expect(proof.deliveredAt).toEqual(currentAt);
      if (state === 'read') expect(proof.readAt).toEqual(currentAt);
      expect(jobModel.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId: 'tenant-a',
          providerMessageId: 'provider-1',
          providerCallbackAuthenticated: true,
        }),
      );
    },
  );

  it('throws when resend payload was already pruned', async () => {
    const { service } = createHarness();
    const adapter = {
      channel: 'email' as const,
      provider: 'smtp' as const,
      send: jest.fn(),
    };

    await expect(
      service.resendForTenant({ tenantId: 'tenant-a', deliveryJobId: 'missing' }, adapter),
    ).rejects.toThrow('retry payload expired');
  });
});
