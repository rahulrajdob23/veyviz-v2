import { DeliveryOutboxService } from './delivery-outbox.service';
import { DeliveryAttemptSchema } from '../models/delivery-attempt.model';
import { DeliveryJobSchema } from '../models/delivery-job.model';
import { DeliveryProviderError } from '@veyviz/shared/dist/domain/delivery-outbox';
import { hashDeliveryRecipient } from '@veyviz/shared/dist/domain/delivery-outbox-hash';

type ModelRecord = Record<string, unknown>;

function execResult<T>(value: T) {
  const query={exec:jest.fn(async()=>value),session:jest.fn()};query.session.mockReturnValue(query);return query;
}

function createHarness() {
  const createdJobs: ModelRecord[] = [];
  const createdAttempts: ModelRecord[] = [];
  const jobModel = {
    db: { startSession: jest.fn().mockImplementation(async()=>({withTransaction:async(work:()=>Promise<unknown>)=>work(),inTransaction:()=>true,endSession:async()=>undefined})) },
    create: jest.fn(async (value: ModelRecord | ModelRecord[]) => {
      const row=Array.isArray(value)?value[0]:value;
      const record = {
        _id: `job-${createdJobs.length + 1}`,
        ...row,
        toObject() {
          return { ...this };
        },
      };
      createdJobs.push(record);
      return Array.isArray(value)?[record]:record;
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
    updateMany: jest.fn(() =>
      execResult({ matchedCount: 1, modifiedCount: 1 }),
    ),
    countDocuments: jest.fn((query?: ModelRecord) => {
      void query;
      return execResult(0);
    }),
  };
  const attemptModel = {
    create: jest.fn(async (value: ModelRecord | ModelRecord[]) => {
      const row=Array.isArray(value)?value[0]:value;
      createdAttempts.push(row);
      return Array.isArray(value)?[row]:row;
    }),
    updateOne: jest.fn(() => execResult({ matchedCount: 1, modifiedCount: 1 })),
  };
  const service=new DeliveryOutboxService(jobModel as never,attemptModel as never);
  // Authorization is an explicit fixture port; the real cutover gate is covered by Mongo suites.
  service.registerLegacyCutoverGate({legacyAdmissionInSession:jest.fn(async()=>true)});
  return {
    attemptModel,
    createdAttempts,
    createdJobs,
    jobModel,
    service,
  };
}

function claimedJob(overrides: ModelRecord = {}) {
  const createdAt = new Date('2026-07-04T08:00:00.000Z');
  return {
    _id: 'job-1',
    tenantId: 'tenant-a',
    sourceDomain: 'alerts',
    sourceId: 'alert-1',
    recipientHash: 'sha256:recipient',
    recipientMasked: 'o***s@example.com',
    channel: 'email',
    provider: 'smtp',
    status: 'sending',
    idempotencyKey: 'sha256:storage-key',
    providerRequestKey: 'veyviz-provider-key',
    providerAcceptanceState: 'pending',
    payload: { to: 'ops@example.com', subject: 'Alert' },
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

describe('DeliveryOutboxService durable worker', () => {
  it('Meta empty and single-status batches retain the existing no-transaction path', async () => {
    const { jobModel, service } = createHarness();
    await service.recordMetaProviderCallbacks([]);
    expect(jobModel.find).not.toHaveBeenCalled();
    const job = claimedJob({ status: 'sent' });
    jobModel.find.mockReturnValueOnce(execResult([job]));
    jobModel.findOneAndUpdate.mockReturnValueOnce(execResult(job));
    await service.recordMetaProviderCallbacks([{ providerMessageId: 'wamid-1', recipientId: '919876543210', state: 'delivered', occurredAt: new Date() }]);
    expect(jobModel.db.startSession).not.toHaveBeenCalled();
    expect(jobModel.findOneAndUpdate).toHaveBeenCalledWith(expect.anything(), expect.anything(), { new: true });
  });

  it('Meta multi-status reads and CAS writes share exactly one transaction session', async () => {
    const { jobModel, service } = createHarness();
    const session = { withTransaction: jest.fn(async (work: () => Promise<void>) => work()), endSession: jest.fn(async () => undefined) };
    jobModel.db.startSession.mockResolvedValue(session);
    const first = claimedJob({ status: 'sent', tenantId: 'tenant-a' }), second = claimedJob({ status: 'sent', tenantId: 'tenant-b', _id: 'job-2' });
    const q1 = execResult([first]), q2 = execResult([second]);
    jobModel.find.mockReturnValueOnce(q1).mockReturnValueOnce(q2);
    jobModel.findOneAndUpdate.mockReturnValueOnce(execResult(first)).mockReturnValueOnce(execResult(second));
    await service.recordMetaProviderCallbacks(['wamid-1', 'wamid-2'].map(providerMessageId => ({ providerMessageId, recipientId: '919876543210', state: 'delivered' as const, occurredAt: new Date() })));
    expect(session.withTransaction).toHaveBeenCalledTimes(1);
    expect(q1.session).toHaveBeenCalledWith(session); expect(q2.session).toHaveBeenCalledWith(session);
    for (const call of jobModel.findOneAndUpdate.mock.calls) expect(call[2]).toEqual({ new: true, session });
    expect(jobModel.findOneAndUpdate.mock.calls[0][0]).toEqual(expect.objectContaining({ tenantId: 'tenant-a' }));
    expect(jobModel.findOneAndUpdate.mock.calls[1][0]).toEqual(expect.objectContaining({ tenantId: 'tenant-b' }));
    expect(session.endSession).toHaveBeenCalledTimes(1);
  });

  it.each(['missing', 'ambiguous', 'not-ready'])('Meta %s second member rejects the transaction without a nonatomic fallback', async kind => {
    const { jobModel, service } = createHarness();
    const session = { withTransaction: jest.fn(async (work: () => Promise<void>) => work()), endSession: jest.fn(async () => undefined) };
    jobModel.db.startSession.mockResolvedValue(session);
    const first = claimedJob({ status: 'sent' }), second = claimedJob({ status: kind === 'not-ready' ? 'queued' : 'sent' });
    const q1 = execResult([first]), q2 = execResult(kind === 'missing' ? [] : kind === 'ambiguous' ? [second, second] : [second]);
    jobModel.find.mockReturnValueOnce(q1).mockReturnValueOnce(q2);
    jobModel.findOneAndUpdate.mockReturnValueOnce(execResult(first));
    await expect(service.recordMetaProviderCallbacks(['wamid-1', 'wamid-2'].map(providerMessageId => ({ providerMessageId, recipientId: '919876543210', state: 'delivered' as const, occurredAt: new Date() })))).rejects.toThrow(kind === 'not-ready' ? 'acceptance is not ready' : 'association is not ready');
    expect(session.withTransaction).toHaveBeenCalledTimes(1); expect(session.endSession).toHaveBeenCalledTimes(1);
    expect(jobModel.find).toHaveBeenCalledTimes(2); expect(q1.session).toHaveBeenCalledWith(session); expect(q2.session).toHaveBeenCalledWith(session);
    expect(jobModel.findOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(jobModel.findOneAndUpdate.mock.calls[0][2]).toEqual({ new: true, session });
    // Real rollback is proved with the retained native Mongo fixture, not this session mock.
  });

  it.each(['session-start', 'transaction'])('Meta %s outage is a sanitized retryable refusal, never a partial fallback', async boundary => {
    const { jobModel, service } = createHarness();
    const session = { withTransaction: jest.fn(async () => { throw new Error('private driver configuration'); }), endSession: jest.fn(async () => undefined) };
    if (boundary === 'session-start') jobModel.db.startSession.mockRejectedValue(new Error('private driver configuration'));
    else jobModel.db.startSession.mockResolvedValue(session);
    await expect(service.recordMetaProviderCallbacks(['wamid-1', 'wamid-2'].map(providerMessageId => ({ providerMessageId, recipientId: '919876543210', state: 'delivered' as const, occurredAt: new Date() })))).rejects.toThrow('Meta delivery callback transaction is unavailable; retry callback');
    expect(jobModel.find).not.toHaveBeenCalled(); expect(jobModel.findOneAndUpdate).not.toHaveBeenCalled();
    if (boundary === 'transaction') expect(session.endSession).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('ambiguous acceptance preserves evidence; genuine provider idempotency=%s', async (keyed) => {
    const { jobModel, attemptModel, service } = createHarness();
    const fail = async () => { throw new DeliveryProviderError('lost acknowledgment', { acceptanceIndeterminate: true }); };
    const adapter = { channel: 'email' as const, provider: 'smtp' as const, send: jest.fn(fail),
      ...(keyed ? { sendWithIdempotencyKey: jest.fn(fail) } : {}) };
    service.registerAdapter(adapter, { supportsProviderIdempotency: true });
    jobModel.findOneAndUpdate.mockReturnValueOnce(execResult(null))
      .mockReturnValueOnce(execResult(claimedJob())).mockReturnValueOnce(execResult(null));
    await service.processDueJobs(new Date('2026-07-04T08:00:00Z'));
    expect(jobModel.updateOne).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
      $set: expect.objectContaining({ status: keyed ? 'retry_scheduled' : 'retry_dead', providerAcceptanceState: 'indeterminate' }),
    }));
    expect(attemptModel.updateOne).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      $set: expect.objectContaining({ providerAcceptanceState: 'indeterminate' }),
    }));
    if (keyed) expect(adapter.sendWithIdempotencyKey).toHaveBeenCalledWith(expect.anything(), 'veyviz-provider-key');
    else expect(adapter.send).toHaveBeenCalledTimes(1);
  });
  it('binds Meta callbacks to the stored tenant and recipient and uses an atomic status comparison', async () => {
    const { jobModel, service } = createHarness();
    const job = claimedJob({
      status: 'sent',
      provider: 'meta',
      channel: 'whatsapp',
      providerMessageId: 'wamid-1',
    });
    jobModel.find.mockReturnValueOnce(execResult([job]));
    jobModel.findOneAndUpdate.mockReturnValueOnce(execResult(job));
    const occurredAt = new Date('2026-07-04T09:00:00Z');
    await expect(
      service.recordMetaProviderCallback({
        providerMessageId: 'wamid-1',
        recipientId: '919876543210',
        state: 'failed',
        occurredAt,
        errorCode: 131026,
      }),
    ).resolves.toEqual({ applied: true });
    expect(jobModel.find).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'meta',
        channel: 'whatsapp',
        providerMessageId: 'wamid-1',
        recipientHash: expect.stringMatching(/^sha256:/),
      }),
    );
    expect(jobModel.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        providerCallbackAt: { $exists: false },
        providerCallbackState: { $exists: false },
      }),
      expect.objectContaining({
        $set: expect.objectContaining({
          status: 'failed',
          providerCallbackAt: occurredAt,
          failureReason: 'Meta delivery failed (code 131026)',
        }),
      }),
      { new: true },
    );
  });

  it('records Meta delivery and clears the retained retry payload', async () => {
    const { jobModel, service } = createHarness();
    const job = claimedJob({
      status: 'sent',
      provider: 'meta',
      channel: 'whatsapp',
      providerMessageId: 'wamid-1',
      deliveryState: 'accepted',
    });
    jobModel.find.mockReturnValueOnce(execResult([job]));
    jobModel.findOneAndUpdate.mockReturnValueOnce(execResult(job));
    const occurredAt = new Date('2026-07-04T09:30:00Z');

    await expect(
      service.recordMetaProviderCallback({
        providerMessageId: 'wamid-1',
        recipientId: '919876543210',
        state: 'delivered',
        occurredAt,
      }),
    ).resolves.toEqual({ applied: true });

    expect(jobModel.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        providerCallbackState: { $exists: false },
      }),
      expect.objectContaining({
        $set: expect.objectContaining({
          status: 'sent',
          deliveryState: 'delivered',
          providerCallbackAuthenticated: true,
          providerCallbackState: 'delivered',
          providerDeliveredAt: occurredAt,
        }),
        $unset: { payload: '', failureReason: '', failedAt: '' },
      }),
      { new: true },
    );
  });

  it.each([
    ['read', 'delivered', '2026-07-04T10:00:00Z'],
    ['delivered', 'failed', '2026-07-04T10:00:00Z'],
    ['accepted', 'delivered', '2026-07-04T08:00:00Z'],
    ['delivered', 'delivered', '2026-07-04T09:00:00Z'],
  ] as const)(
    'ignores stale or regressive Meta receipts %s → %s',
    async (previousState, state, time) => {
      const { jobModel, service } = createHarness();
      jobModel.find.mockReturnValueOnce(
        execResult([
          claimedJob({
            status: 'sent',
            providerCallbackState: previousState,
            providerCallbackAt: new Date('2026-07-04T09:00:00Z'),
          }),
        ]),
      );
      await expect(
        service.recordMetaProviderCallback({
          providerMessageId: 'wamid-1',
          recipientId: '919876543210',
          state,
          occurredAt: new Date(time),
        }),
      ).resolves.toEqual({ applied: false });
      expect(jobModel.findOneAndUpdate).not.toHaveBeenCalled();
    },
  );

  it('returns a retryable error for a callback that arrived before send acceptance was persisted', async () => {
    const { service } = createHarness();
    await expect(
      service.recordMetaProviderCallback({
        providerMessageId: 'wamid-early',
        recipientId: '919876543210',
        state: 'delivered',
        occurredAt: new Date(),
      }),
    ).rejects.toThrow('association is not ready');
  });

  it('rechecks a callback after an atomic write loses a race', async () => {
    const { jobModel, service } = createHarness();
    const before = claimedJob({
      status: 'sent',
      providerCallbackState: 'accepted',
      providerCallbackAt: new Date('2026-07-04T08:00:00Z'),
    });
    const concurrent = {
      ...before,
      providerCallbackState: 'delivered',
      providerCallbackAt: new Date('2026-07-04T08:30:00Z'),
    };
    jobModel.find
      .mockReturnValueOnce(execResult([before]))
      .mockReturnValueOnce(execResult([concurrent]));
    jobModel.findOneAndUpdate
      .mockReturnValueOnce(execResult(null))
      .mockReturnValueOnce(execResult(concurrent));
    await expect(
      service.recordMetaProviderCallback({
        providerMessageId: 'wamid-1',
        recipientId: '919876543210',
        state: 'read',
        occurredAt: new Date('2026-07-04T09:00:00Z'),
      }),
    ).resolves.toEqual({ applied: true });
    expect(jobModel.findOneAndUpdate).toHaveBeenCalledTimes(2);
    expect(jobModel.findOneAndUpdate.mock.calls[1][0]).toEqual(
      expect.objectContaining({
        providerCallbackState: 'delivered',
        providerCallbackAt: concurrent.providerCallbackAt,
      }),
    );
  });

  it('retains the Meta retry payload after acceptance until recipient delivery is known', async () => {
    const { jobModel, service } = createHarness();
    service.registerAdapter({
      channel: 'whatsapp',
      provider: 'meta',
      send: async () => ({ providerMessageId: 'wamid-1' }),
    });
    jobModel.findOneAndUpdate
      .mockReturnValueOnce(execResult(null))
      .mockReturnValueOnce(
        execResult(claimedJob({ channel: 'whatsapp', provider: 'meta' })),
      )
      .mockReturnValueOnce(execResult(null));
    await service.processDueJobs(new Date('2026-07-04T08:00:00Z'));
    const update = jobModel.updateOne.mock.calls[0] as unknown as [
      unknown,
      { $set: Record<string, unknown>; $unset: Record<string, unknown> },
    ];
    expect(update[1].$set.deliveryState).toBe('accepted');
    expect(update[1].$unset).not.toHaveProperty('payload');
  });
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
    // The worker claim query carries no tenantId, so the claim index must not be
    // tenant-prefixed, and its key order must match the {retryAfter, createdAt} sort.
    const providerClaim = DeliveryJobSchema.indexes().find(
      ([, options]) =>
        (options as { name?: string } | undefined)?.name ===
        'delivery_job_provider_due_claim',
    );
    expect(Object.keys(providerClaim?.[0] ?? {})).toEqual([
      'channel',
      'provider',
      'status',
      'retryAfter',
      'createdAt',
    ]);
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
      queued: 2,
      sending: 1,
      sent: 7,
      failed: 0,
      retry_scheduled: 3,
      retry_dead: 1,
    };
    jobModel.countDocuments.mockImplementation((query: ModelRecord = {}) => {
      if (typeof query.status === 'string')
        return execResult(counts[query.status] ?? 0);
      if (query.providerAcceptanceState === 'indeterminate')
        return execResult(1);
      return execResult(4);
    });

    await expect(
      service.readRuntimeMetrics(new Date('2026-07-10T08:00:00.000Z')),
    ).resolves.toEqual({
      statusCounts: counts,
      due: 4,
      indeterminate: 1,
    });
  });

  it.each(['10000000000', '+10000000000', 'whatsapp:+10000000000', 'whatsapp:10000000000'])
    ('reuses retained WhatsApp %s identity without rewriting accepted rows or their original provider', async (legacy) => {
      const { jobModel, service } = createHarness();
      const old = claimedJob({ channel: 'whatsapp', provider: 'aisensy', status: 'sent',
        recipientHash: hashDeliveryRecipient(legacy), payload: undefined, providerAcceptanceState: 'accepted' });
      jobModel.findOne.mockReturnValueOnce(execResult(old));
      const result = await (service as any).enqueue({ tenantId: 'tenant-a', sourceDomain: 'alerts',
        sourceId: 'alert-1', recipient: '10000000000', channel: 'whatsapp', provider: 'meta',
        idempotencyKey: 'new-caller-key', payload: { destination: '10000000000' } }, new Date());
      expect(result).toEqual({ inserted: false, record: old });
      expect(jobModel.findOne).toHaveBeenCalledWith({ tenantId: 'tenant-a', sourceDomain: 'alerts',
        sourceId: 'alert-1', channel: 'whatsapp', recipientHash: { $in: [
          '10000000000', '+10000000000', 'whatsapp:+10000000000', 'whatsapp:10000000000',
        ].map(hashDeliveryRecipient) } });
      expect(jobModel.create).not.toHaveBeenCalled();
      expect(jobModel.updateOne).not.toHaveBeenCalled();
    });

  it('gives equivalent new WhatsApp inputs one canonical unique key while preserving tenant/source/channel/recipient separation', async () => {
    const { service, createdJobs } = createHarness();
    const base = { tenantId: 'tenant-a', sourceDomain: 'alerts', sourceId: 'alert-1',
      recipient: '10000000000', channel: 'whatsapp', provider: 'meta', idempotencyKey: 'caller', payload: {} };
    for (const recipient of ['10000000000', '+10000000000', 'whatsapp:+10000000000', 'whatsapp:10000000000']) {
      await (service as any).enqueue({ ...base, recipient }, new Date());
    }
    expect(new Set(createdJobs.map(row => row.idempotencyKey)).size).toBe(1);
    expect(createdJobs.every(row => row.recipientHash === hashDeliveryRecipient('10000000000'))).toBe(true);
    const canonicalKey = createdJobs[0].idempotencyKey;
    for (const delta of [{ tenantId: 'tenant-b' }, { sourceId: 'alert-2' }, { sourceDomain: 'reports' },
      { recipient: '10000000001' }, { channel: 'email', provider: 'smtp' }]) {
      const result = await (service as any).enqueue({ ...base, ...delta }, new Date());
      expect(result.record.idempotencyKey).not.toBe(canonicalKey);
    }
  });

  it.each(['queued', 'retry_scheduled', 'sent', 'retry_dead'])('keeps captured presentation and idempotency unchanged for retained %s jobs', async (status) => {
    const { service, jobModel } = createHarness();
    const snapshot = { version: 'operator.v1', locale: 'en', testReplay: true, typeLabel: 'Original label',
      alertUrl: 'https://staging.veyviz.com/en/alerts?alertId=alert-1',
      template: { name: 'veyviz_critical_alert_v2', version: 'v2', language: 'en', parameters: ['TEST REPLAY — Original label', 'Original camera', 'Original zone', 'Original site', 'Original time'] } };
    const retained = claimedJob({ channel: 'whatsapp', provider: 'meta', status, recipientHash: hashDeliveryRecipient('10000000000'),
      payload: { destination: '10000000000', presentation: snapshot },
      providerAcceptanceState: status === 'sent' ? 'accepted' : status === 'retry_dead' ? 'indeterminate' : 'not_started' });
    const original = JSON.stringify(retained);
    jobModel.findOne.mockReturnValueOnce(execResult(retained));
    const result = await (service as any).enqueue({ tenantId: 'tenant-a', sourceDomain: 'alerts', sourceId: 'alert-1',
      recipient: '10000000000', channel: 'whatsapp', provider: 'aisensy', idempotencyKey: 'changed-caller-key',
      payload: { presentation: { ...snapshot, locale: 'en', typeLabel: 'Changed label' } } }, new Date());
    expect(result.record.payload.presentation).toEqual(snapshot);
    expect(result.record.idempotencyKey).toBe(retained.idempotencyKey);
    expect(JSON.stringify(retained)).toBe(original);
    expect(jobModel.create).not.toHaveBeenCalled();
    expect(jobModel.updateOne).not.toHaveBeenCalled();
  });

  it('reuses the canonical winner after an equivalent new WhatsApp insert loses the unique-key race', async () => {
    const { service, jobModel } = createHarness();
    const winner = claimedJob({ channel: 'whatsapp', provider: 'meta', recipientHash: hashDeliveryRecipient('10000000000') });
    jobModel.create.mockRejectedValueOnce({ code: 11000 });
    jobModel.findOne.mockReturnValueOnce(execResult(null)).mockReturnValueOnce(execResult(winner));
    await expect((service as any).enqueue({ tenantId: 'tenant-a', sourceDomain: 'alerts', sourceId: 'alert-1',
      recipient: 'whatsapp:+10000000000', channel: 'whatsapp', provider: 'aisensy', idempotencyKey: 'caller',
      payload: { destination: '10000000000' } }, new Date())).resolves.toEqual({ inserted: false, record: winner });
    expect(jobModel.findOne).toHaveBeenNthCalledWith(2, { tenantId: 'tenant-a', idempotencyKey: expect.stringMatching(/^sha256:/) });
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
        sourceDomain: 'alerts',
        sourceId: 'alert-1',
        recipient: 'Ops@example.com',
        channel: 'email',
        provider: 'smtp',
        idempotencyKey: 'tenant-a:alerts:alert-1:email:ops@example.com',
        payload: { to: 'Ops@example.com', subject: 'Alert' },
      },
      adapter,
      now,
    );

    expect(result).toMatchObject({
      status: 'queued',
      attemptCount: 0,
      recipientMasked: 'o***s@example.com',
      recipientResolvedAt: now,
      expiresAt: new Date('2026-12-31T08:00:00.000Z'),
    });
    expect(adapter.send).not.toHaveBeenCalled();
    const created=jobModel.create.mock.calls[0][0];const persisted=Array.isArray(created)?created[0]:created;
    expect(persisted.idempotencyKey).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(persisted.idempotencyKey).not.toContain('ops@example.com');
    expect(persisted.providerRequestKey).toMatch(/^veyviz-[a-f0-9]{64}$/);
    expect(persisted).not.toHaveProperty('deliveryState');
  });

  it('atomically claims due work, records acceptance, and prunes the payload', async () => {
    const { attemptModel, createdAttempts, jobModel, service } =
      createHarness();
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
    expect(adapter.send).toHaveBeenCalledWith(job.payload);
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

  it('records simulated provider execution as test mode without acceptance', async () => {
    const { jobModel, service } = createHarness();
    const now = new Date('2026-07-04T08:00:00.000Z');
    const job = claimedJob({ channel: 'whatsapp', provider: 'aisensy' });
    const adapter = {
      channel: 'whatsapp' as const,
      provider: 'aisensy' as const,
      send: jest.fn(async () => ({
        providerMessageId: undefined,
        submission: 'simulated' as const,
      })),
    };
    service.registerAdapter(adapter);
    jobModel.findOneAndUpdate
      .mockReturnValueOnce(execResult(null))
      .mockReturnValueOnce(execResult(job))
      .mockReturnValueOnce(execResult(null));

    await service.processDueJobs(now);

    expect(jobModel.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({ _id: 'job-1', status: 'sending' }),
      expect.objectContaining({
        $set: expect.objectContaining({
          status: 'sent',
          deliveryState: 'test_mode',
          dryRun: true,
          providerAcceptanceState: 'not_started',
        }),
        $unset: expect.objectContaining({
          providerMessageId: '',
          acceptedAt: '',
          payload: '',
        }),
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
    const failedUpdate=execResult({matchedCount:1,modifiedCount:1});
    failedUpdate.exec.mockRejectedValueOnce(new Error('database unavailable after provider acceptance'));
    attemptModel.updateOne.mockReturnValueOnce(failedUpdate);
    const loggerError = jest
      .spyOn(
        (service as unknown as { logger: { error: (message: string) => void } })
          .logger,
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
      sourceDomain: 'alerts',
      sourceId: 'alert-1',
      retryAfter,
    });

    expect(jobModel.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        sourceDomain: 'alerts',
        sourceId: 'alert-1',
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
      expect.objectContaining({
        _id: 'job-1',
        tenantId: 'tenant-a',
        status: 'retry_scheduled',
        updatedAt: job.updatedAt,
        providerCallbackAt: { $exists: false },
        providerCallbackState: { $exists: false },
      }),
      expect.objectContaining({
        $set: expect.objectContaining({ status: 'queued', retryAfter: now }),
      }),
    );
    expect(result).not.toHaveProperty('providerCallbackState');
  });

  it('does not erase a delivery callback that races with explicit resend', async () => {
    const { jobModel, service } = createHarness();
    const job = claimedJob({ status: 'retry_scheduled', attemptCount: 1 });
    jobModel.findOne.mockReturnValueOnce(execResult(job));
    jobModel.updateOne.mockReturnValueOnce(
      execResult({ matchedCount: 0, modifiedCount: 0 }),
    );
    const adapter = {
      channel: 'whatsapp' as const,
      provider: 'meta' as const,
      send: jest.fn(),
    };

    await expect(
      service.resendForTenant(
        { tenantId: 'tenant-a', deliveryJobId: 'job-1' },
        adapter,
        new Date('2026-07-04T08:10:00.000Z'),
      ),
    ).rejects.toThrow('delivery state changed');
    expect(jobModel.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({
        providerCallbackAuthenticated: { $exists: false },
      }),
      expect.any(Object),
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
      sourceDomain: 'alerts',
      sourceId: 'alert-1',
    });

    expect(result[0]).not.toHaveProperty('payload');
    expect(jobModel.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', sourceDomain: 'alerts', sourceId: 'alert-1' });
    expect(result[0]).not.toHaveProperty('idempotencyKey');
    expect(result[0]).not.toHaveProperty('providerRequestKey');
    expect(result[0].failureReason).not.toContain('private-value');
    expect(result[0].failureReason).not.toContain('+15550001111');
  });

  it('queries all exact source IDs within the requested tenant/domain and preserves retained delivery states', async () => {
    const { jobModel, service } = createHarness();
    const rows = [
      claimedJob({ _id: 'job-open', sourceId: 'open-event', status: 'sent', providerAcceptanceState: 'accepted' }),
      claimedJob({ _id: 'job-next', sourceId: 'Event-2', status: 'retry_scheduled', channel: 'whatsapp', provider: 'meta' }),
      claimedJob({ _id: 'foreign-tenant', tenantId: 'tenant-b', sourceId: 'open-event' }),
      claimedJob({ _id: 'foreign-domain', sourceDomain: 'reports', sourceId: 'open-event' }),
      claimedJob({ _id: 'foreign-source', sourceId: 'unrelated-event' }),
    ];
    jobModel.find.mockImplementation((filter?: ModelRecord) => execResult(rows.filter(row =>
      row.tenantId === filter?.tenantId && row.sourceDomain === filter?.sourceDomain &&
      (filter?.sourceId as { $in: string[] }).$in.includes(row.sourceId))));
    const result = await service.listForTenant({ tenantId: 'tenant-a', sourceDomain: 'alerts',
      sourceIds: ['open-event', 'Event-2', 'open-event'] });
    expect(jobModel.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', sourceDomain: 'alerts',
      sourceId: { $in: ['open-event', 'Event-2'] } });
    expect(result).toMatchObject([{ id: 'job-open', state: 'submitted' }, { id: 'job-next', state: 'retrying' }]);
    expect(JSON.stringify(result)).not.toMatch(/foreign-|ops@example.com|storage-key|claim-token/);
  });

  it('retains every optional proof filter when using multiple sources', async () => {
    const { jobModel, service } = createHarness();
    await service.listForTenant({ tenantId: 'tenant-a', sourceDomain: 'alerts', sourceIds: ['_legacy', '.legacy', ':legacy', '-legacy'],
      deliveryJobId: 'job-1', channel: 'whatsapp', provider: 'meta', status: 'sent' });
    expect(jobModel.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', sourceDomain: 'alerts',
      sourceId: { $in: ['_legacy', '.legacy', ':legacy', '-legacy'] }, _id: 'job-1', channel: 'whatsapp', provider: 'meta', status: 'sent' });
  });

  it('never widens an explicit empty source set into a tenant-wide query', async () => {
    const { jobModel, service } = createHarness();
    await expect(service.listForTenant({ tenantId: 'tenant-a', sourceDomain: 'alerts', sourceIds: [] })).resolves.toEqual([]);
    expect(jobModel.find).not.toHaveBeenCalled();
  });

  it.each([
    { sourceIds: [''], sourceDomain: 'alerts' }, { sourceIds: ['bad/id'], sourceDomain: 'alerts' },
    { sourceIds: ['x'.repeat(201)], sourceDomain: 'alerts' },
    { sourceIds: ['event-1'], sourceDomain: 'reports' }, { sourceIds: ['event-1'] },
    { sourceIds: ['event-1'], sourceId: 'event-2', sourceDomain: 'alerts' },
    { sourceIds: 'event-1', sourceDomain: 'alerts' },
    { sourceIds: Array.from({ length: 501 }, (_, i) => `event-${i}`), sourceDomain: 'alerts' },
  ])('refuses invalid explicit source sets before querying (%p)', async selector => {
    const { jobModel, service } = createHarness();
    await expect(service.listForTenant({ tenantId: 'tenant-a', ...selector } as never)).rejects.toThrow('Invalid delivery source IDs');
    expect(jobModel.find).not.toHaveBeenCalled();
  });

  it('propagates multi-source storage errors without returning an empty success', async () => {
    const { jobModel, service } = createHarness();
    const failure = new Error('owner read unavailable');
    const failedFind=execResult<ModelRecord[]>([]);failedFind.exec.mockRejectedValueOnce(failure);jobModel.find.mockReturnValueOnce(failedFind);
    await expect(service.listForTenant({ tenantId: 'tenant-a', sourceDomain: 'alerts', sourceIds: ['event-1'] }))
      .rejects.toBe(failure);
  });

  it('preserves the established internal tenant-only reader when the new selector is omitted', async () => {
    const { jobModel, service } = createHarness();
    await service.listForTenant({ tenantId: 'tenant-a' });
    expect(jobModel.find).toHaveBeenCalledWith({ tenantId: 'tenant-a' });
  });

  it('aggregates retained alert delivery truth by channel without the report 100 alert cap', async () => {
    const { jobModel, service } = createHarness();
    const batchSizes: number[] = [];
    const rows = [
      { channel: 'email', dryRun: true, status: 'sent' },
      { channel: 'email', status: 'sent', providerAcceptanceState: 'accepted' },
      {
        channel: 'whatsapp',
        status: 'sent',
        providerCallbackAuthenticated: true,
        providerCallbackState: 'delivered',
        providerDeliveredAt: new Date('2026-07-04T09:00:00.000Z'),
      },
      { channel: 'whatsapp', status: 'retry_scheduled' },
      { channel: 'email', status: 'failed' },
    ];
    jobModel.find.mockImplementation((filter: ModelRecord = {}) => {
      const ids = filter.sourceId as { $in: string[] };
      batchSizes.push(ids.$in.length);
      const query = {
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue(rows),
      };
      return query as any;
    });

    const result = await service.summarizeForSources({
      tenantId: 'tenant-a',
      sourceDomain: 'alerts',
      sourceIds: Array.from({ length: 501 }, (_, index) => `alert-${index}`),
    });

    expect(batchSizes).toEqual([500, 1]);
    expect(jobModel.find).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      sourceDomain: 'alerts',
      sourceId: { $in: expect.any(Array) },
    });
    expect(result).toEqual({
      deliveryJobs: 10,
      counts: {
        test_only: 2,
        queued: 0,
        sending: 0,
        submitted: 2,
        delivered: 2,
        read: 0,
        retrying: 2,
        failed: 2,
        unknown: 0,
      },
      byChannel: {
        email: {
          test_only: 2,
          queued: 0,
          sending: 0,
          submitted: 2,
          delivered: 0,
          read: 0,
          retrying: 0,
          failed: 2,
          unknown: 0,
        },
        whatsapp: {
          test_only: 0,
          queued: 0,
          sending: 0,
          submitted: 0,
          delivered: 2,
          read: 0,
          retrying: 2,
          failed: 0,
          unknown: 0,
        },
      },
    });
    expect(JSON.stringify(result)).not.toContain('recipient');
  });

  it('requires tenant-bound authenticated callback evidence for delivered truth', async () => {
    const { jobModel, service } = createHarness();
    const occurredAt = new Date('2026-07-04T09:00:00.000Z');
    jobModel.findOneAndUpdate.mockReturnValueOnce(
      execResult(
        claimedJob({
          status: 'sent',
          providerMessageId: 'provider-1',
          providerCallbackState: 'delivered',
          providerCallbackAuthenticated: true,
          providerCallbackKeyId: 'key-1',
          providerDeliveredAt: occurredAt,
        }),
      ),
    );

    const proof = await service.recordAuthenticatedProviderCallback({
      tenantId: 'tenant-a',
      providerMessageId: 'provider-1',
      state: 'delivered',
      occurredAt,
      callbackKeyId: 'key-1',
    });

    expect(jobModel.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        providerMessageId: 'provider-1',
      }),
      expect.objectContaining({
        $set: expect.objectContaining({ providerCallbackAuthenticated: true }),
      }),
      { new: true },
    );
    expect(proof.state).toBe('delivered');
    expect(proof.callbackEvidence).toEqual(
      expect.objectContaining({
        authenticatedCallback: true,
        state: 'delivered',
      }),
    );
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
      service.resendForTenant(
        { tenantId: 'tenant-a', deliveryJobId: 'missing' },
        adapter,
      ),
    ).rejects.toThrow('retry payload expired');
  });
});

it.each([2, 3])('routes execution version %s only to an explicitly supported owner',async version=>{
  const {service}=createHarness(),send=jest.fn(),execute=jest.fn().mockResolvedValue('held'),release=jest.fn();
  Reflect.set(service,'requestDrain',()=>undefined);Reflect.set(service,'recoverStaleClaims',jest.fn());
  Reflect.set(service,'claimDueJob',jest.fn().mockResolvedValueOnce(claimedJob({payload:{notificationDecision:{policyExecutionVersion:version}}})).mockResolvedValue(undefined));
  Reflect.set(service,'releaseClaimBeforeSend',release);
  service.registerAdapter({channel:'email',provider:'smtp',send});service.registerI4ProviderExecutionOwner({execute} as never);
  await service.processDueJobs();
  expect(send).not.toHaveBeenCalled();expect(execute).toHaveBeenCalledTimes(version===2?1:0);expect(release).toHaveBeenCalledTimes(1);
  service.onModuleDestroy();
});
