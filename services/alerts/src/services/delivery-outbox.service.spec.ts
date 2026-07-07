import { DeliveryOutboxService } from './delivery-outbox.service';

type ModelRecord = Record<string, any>;

function duplicateKeyError() {
  const error = new Error('duplicate key');
  (error as Error & { code?: number }).code = 11000;
  return error;
}

function execResult<T>(value: T) {
  return { exec: jest.fn(async () => value) };
}

function createModelHarness() {
  const createdJobs: ModelRecord[] = [];
  const createdAttempts: ModelRecord[] = [];
  const jobModel = {
    create: jest.fn(async (row: ModelRecord) => {
      const recordId = `job-${createdJobs.length + 1}`;
      const record = {
        _id: recordId,
        ...row,
        toObject: () => ({
          _id: recordId,
          ...row,
        }),
      };
      createdJobs.push(record);
      return record;
    }),
    findOne: jest.fn((): any => execResult(null)),
    find: jest.fn((): any => execResult([])),
    updateOne: jest.fn(() => execResult({ modifiedCount: 1 })),
    updateMany: jest.fn(() =>
      execResult({ matchedCount: 1, modifiedCount: 1 }),
    ),
  };
  const attemptModel = {
    create: jest.fn(async (row: ModelRecord) => {
      createdAttempts.push(row);
      return row;
    }),
  };
  return {
    createdAttempts,
    createdJobs,
    jobModel,
    service: new DeliveryOutboxService(
      jobModel as never,
      attemptModel as never,
    ),
  };
}

describe('DeliveryOutboxService', () => {
  it('stores provider success as sent with hashed and masked recipient metadata', async () => {
    const { createdAttempts, jobModel, service } = createModelHarness();
    const now = new Date('2026-07-04T08:00:00.000Z');
    const adapter = {
      channel: 'email' as const,
      provider: 'smtp' as const,
      send: jest.fn(async () => ({ providerMessageId: 'smtp-message-123' })),
    };

    const result = await service.enqueueAndSend(
      {
        tenantId: 'tenant-a',
        sourceDomain: 'alerts',
        sourceId: 'alert-1',
        recipient: 'Ops.Team@example.com',
        channel: 'email',
        provider: 'smtp',
        idempotencyKey: 'tenant-a:alerts:alert-1:email:ops.team@example.com',
        payload: {
          from: 'alerts@example.com',
          to: 'Ops.Team@example.com',
          subject: 'Alert',
          text: 'Alert body',
        },
      },
      adapter,
      now,
    );

    expect(result).toMatchObject({
      tenantId: 'tenant-a',
      sourceDomain: 'alerts',
      sourceId: 'alert-1',
      recipientHash: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
      recipientMasked: 'o***m@example.com',
      channel: 'email',
      provider: 'smtp',
      providerMessageId: 'smtp-message-123',
      status: 'sent',
      attemptCount: 1,
    });
    expect(result).not.toHaveProperty('recipient');
    expect(jobModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        status: 'queued',
        attemptCount: 0,
        recipientHash: result.recipientHash,
        recipientMasked: 'o***m@example.com',
        idempotencyKey: 'tenant-a:alerts:alert-1:email:ops.team@example.com',
      }),
    );
    expect(createdAttempts).toEqual([
      expect.objectContaining({
        tenantId: 'tenant-a',
        deliveryJobId: 'job-1',
        attemptNumber: 1,
        recipientHash: result.recipientHash,
        recipientMasked: 'o***m@example.com',
        providerMessageId: 'smtp-message-123',
        status: 'sent',
        retryAfter: undefined,
        failureReason: undefined,
        attemptCount: 1,
        idempotencyKey: 'tenant-a:alerts:alert-1:email:ops.team@example.com',
        createdAt: now,
        updatedAt: now,
      }),
    ]);
    expect(createdAttempts[0]).not.toHaveProperty('recipient');
  });

  it('stores retry status and failure reason when a provider send fails', async () => {
    const { createdAttempts, jobModel, service } = createModelHarness();
    const now = new Date('2026-07-04T08:00:00.000Z');
    const adapter = {
      channel: 'email' as const,
      provider: 'smtp' as const,
      send: jest.fn(async () => {
        throw new Error('smtp temporary outage');
      }),
    };

    const result = await service.enqueueAndSend(
      {
        tenantId: 'tenant-a',
        sourceDomain: 'reports',
        sourceId: 'RPT-1',
        recipient: 'ops@example.com',
        channel: 'email',
        provider: 'smtp',
        idempotencyKey: 'tenant-a:reports:RPT-1:email:ops@example.com',
        payload: {
          from: 'reports@example.com',
          to: 'ops@example.com',
          subject: 'Report',
          text: 'Report body',
        },
      },
      adapter,
      now,
    );

    expect(result).toMatchObject({
      status: 'retry_scheduled',
      failureReason: 'smtp temporary outage',
      attemptCount: 1,
    });
    expect(result.retryAfter).toEqual(new Date('2026-07-04T08:00:30.000Z'));
    expect(jobModel.updateOne).toHaveBeenLastCalledWith(
      { _id: 'job-1', tenantId: 'tenant-a' },
      {
        $set: {
          status: 'retry_scheduled',
          failureReason: 'smtp temporary outage',
          retryAfter: new Date('2026-07-04T08:00:30.000Z'),
          updatedAt: now,
        },
        $unset: {
          providerMessageId: '',
        },
      },
    );
    expect(createdAttempts).toEqual([
      expect.objectContaining({
        tenantId: 'tenant-a',
        deliveryJobId: 'job-1',
        attemptNumber: 1,
        failureReason: 'smtp temporary outage',
        status: 'failed',
        retryAfter: new Date('2026-07-04T08:00:30.000Z'),
        attemptCount: 1,
        idempotencyKey: 'tenant-a:reports:RPT-1:email:ops@example.com',
        createdAt: now,
        updatedAt: now,
      }),
    ]);
  });

  it('stores Twilio WhatsApp provider ids on successful alert delivery attempts', async () => {
    const { createdAttempts, service } = createModelHarness();
    const now = new Date('2026-07-04T08:00:00.000Z');
    const adapter = {
      channel: 'whatsapp' as const,
      provider: 'twilio' as const,
      send: jest.fn(async () => ({ providerMessageId: 'SMtwilio123' })),
    };

    const result = await service.enqueueAndSend(
      {
        tenantId: 'tenant-a',
        sourceDomain: 'alerts',
        sourceId: 'alert-1',
        recipient: 'whatsapp:+15550002222',
        channel: 'whatsapp',
        provider: 'twilio',
        idempotencyKey:
          'tenant-a:alerts:alert-1:whatsapp:whatsapp:+15550002222',
        payload: {
          from: 'whatsapp:+15550001111',
          to: 'whatsapp:+15550002222',
          body: 'Alert body',
        },
      },
      adapter,
      now,
    );

    expect(result).toMatchObject({
      tenantId: 'tenant-a',
      sourceDomain: 'alerts',
      sourceId: 'alert-1',
      channel: 'whatsapp',
      provider: 'twilio',
      providerMessageId: 'SMtwilio123',
      status: 'sent',
      attemptCount: 1,
    });
    expect(createdAttempts).toEqual([
      expect.objectContaining({
        tenantId: 'tenant-a',
        deliveryJobId: 'job-1',
        channel: 'whatsapp',
        provider: 'twilio',
        providerMessageId: 'SMtwilio123',
        status: 'sent',
        attemptCount: 1,
        idempotencyKey:
          'tenant-a:alerts:alert-1:whatsapp:whatsapp:+15550002222',
      }),
    ]);
  });

  it('stores Twilio failures as durable retry state instead of only logging', async () => {
    const { createdAttempts, jobModel, service } = createModelHarness();
    const now = new Date('2026-07-04T08:00:00.000Z');
    const adapter = {
      channel: 'whatsapp' as const,
      provider: 'twilio' as const,
      send: jest.fn(async () => {
        throw new Error('twilio transient outage');
      }),
    };

    const result = await service.enqueueAndSend(
      {
        tenantId: 'tenant-a',
        sourceDomain: 'alerts',
        sourceId: 'alert-1',
        recipient: 'whatsapp:+15550002222',
        channel: 'whatsapp',
        provider: 'twilio',
        idempotencyKey:
          'tenant-a:alerts:alert-1:whatsapp:whatsapp:+15550002222',
        payload: {
          from: 'whatsapp:+15550001111',
          to: 'whatsapp:+15550002222',
          body: 'Alert body',
        },
      },
      adapter,
      now,
    );

    expect(result).toMatchObject({
      status: 'retry_scheduled',
      failureReason: 'twilio transient outage',
      retryAfter: new Date('2026-07-04T08:00:30.000Z'),
      attemptCount: 1,
    });
    expect(jobModel.updateOne).toHaveBeenLastCalledWith(
      { _id: 'job-1', tenantId: 'tenant-a' },
      expect.objectContaining({
        $set: expect.objectContaining({
          status: 'retry_scheduled',
          failureReason: 'twilio transient outage',
          retryAfter: new Date('2026-07-04T08:00:30.000Z'),
        }),
      }),
    );
    expect(createdAttempts).toEqual([
      expect.objectContaining({
        tenantId: 'tenant-a',
        deliveryJobId: 'job-1',
        channel: 'whatsapp',
        provider: 'twilio',
        status: 'failed',
        retryAfter: new Date('2026-07-04T08:00:30.000Z'),
        failureReason: 'twilio transient outage',
      }),
    ]);
  });

  it('does not resend an already recorded idempotent delivery job', async () => {
    const { jobModel, service } = createModelHarness();
    const now = new Date('2026-07-04T08:00:00.000Z');
    const existing = {
      _id: 'job-existing',
      tenantId: 'tenant-a',
      sourceDomain: 'alerts',
      sourceId: 'alert-1',
      recipientHash: 'sha256:existing',
      recipientMasked: 'o***s@example.com',
      channel: 'email',
      provider: 'smtp',
      providerMessageId: 'smtp-existing',
      status: 'sent',
      attemptCount: 1,
      idempotencyKey: 'tenant-a:alerts:alert-1:email:ops@example.com',
    };
    jobModel.create.mockRejectedValueOnce(duplicateKeyError());
    jobModel.findOne.mockReturnValueOnce(execResult(existing));
    const adapter = {
      channel: 'email' as const,
      provider: 'smtp' as const,
      send: jest.fn(),
    };

    const result = await service.enqueueAndSend(
      {
        tenantId: 'tenant-a',
        sourceDomain: 'alerts',
        sourceId: 'alert-1',
        recipient: 'ops@example.com',
        channel: 'email',
        provider: 'smtp',
        idempotencyKey: 'tenant-a:alerts:alert-1:email:ops@example.com',
        payload: {},
      },
      adapter,
      now,
    );

    expect(result).toBe(existing);
    expect(adapter.send).not.toHaveBeenCalled();
    expect(jobModel.findOne).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      idempotencyKey: 'tenant-a:alerts:alert-1:email:ops@example.com',
    });
  });

  it('requeues delivery jobs only inside the authenticated tenant scope', async () => {
    const { jobModel, service } = createModelHarness();
    const retryAfter = new Date('2026-07-04T08:05:00.000Z');

    await service.retryForTenant({
      tenantId: 'tenant-a',
      sourceDomain: 'reports',
      sourceId: 'RPT-1',
      retryAfter,
    });

    expect(jobModel.updateMany).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-a',
        sourceDomain: 'reports',
        sourceId: 'RPT-1',
        status: { $in: ['failed', 'retry_scheduled', 'retry_dead'] },
      },
      {
        $set: {
          status: 'queued',
          retryAfter,
          updatedAt: retryAfter,
        },
        $unset: {
          failureReason: '',
          providerMessageId: '',
        },
      },
    );
  });

  it('lists delivery jobs only inside the authenticated tenant scope', async () => {
    const { jobModel, service } = createModelHarness();
    const expected = [
      {
        _id: 'job-tenant-a',
        tenantId: 'tenant-a',
        sourceDomain: 'reports',
        sourceId: 'RPT-1',
      },
    ];
    jobModel.find.mockReturnValueOnce(execResult(expected));

    const result = await (service as any).listForTenant({
      tenantId: 'tenant-a',
      sourceDomain: 'reports',
      sourceId: 'RPT-1',
    });

    expect(result).toBe(expected);
    expect(jobModel.find).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      sourceDomain: 'reports',
      sourceId: 'RPT-1',
    });
  });

  it('resends a failed delivery job through the tenant-scoped retry path', async () => {
    const { createdAttempts, jobModel, service } = createModelHarness();
    const now = new Date('2026-07-04T08:10:00.000Z');
    const failedJob = {
      _id: 'job-1',
      tenantId: 'tenant-a',
      sourceDomain: 'alerts',
      sourceId: 'alert-1',
      recipientHash: 'sha256:existing',
      recipientMasked: 'o***s@example.com',
      channel: 'email',
      provider: 'smtp',
      status: 'retry_scheduled',
      attemptCount: 1,
      idempotencyKey: 'tenant-a:alerts:alert-1:email:ops@example.com',
      payload: {
        to: 'ops@example.com',
        subject: 'Alert',
      },
    };
    jobModel.findOne.mockReturnValueOnce(execResult(failedJob));
    const adapter = {
      channel: 'email' as const,
      provider: 'smtp' as const,
      send: jest.fn(async () => ({ providerMessageId: 'smtp-retry-2' })),
    };

    const result = await (service as any).resendForTenant(
      {
        tenantId: 'tenant-a',
        deliveryJobId: 'job-1',
      },
      adapter,
      now,
    );

    expect(jobModel.findOne).toHaveBeenCalledWith({
      _id: 'job-1',
      tenantId: 'tenant-a',
      status: { $in: ['failed', 'retry_scheduled', 'retry_dead', 'queued'] },
    });
    expect(adapter.send).toHaveBeenCalledWith(failedJob.payload);
    expect(result).toMatchObject({
      status: 'sent',
      providerMessageId: 'smtp-retry-2',
      attemptCount: 2,
    });
    expect(createdAttempts).toEqual([
      expect.objectContaining({
        tenantId: 'tenant-a',
        deliveryJobId: 'job-1',
        attemptNumber: 2,
        providerMessageId: 'smtp-retry-2',
        status: 'sent',
      }),
    ]);
  });
});
