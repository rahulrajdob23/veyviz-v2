import { BadRequestException, ConflictException } from '@nestjs/common';
import { LprOutboxService } from './lpr-outbox.service';
import * as tenantFence from './lpr-tenant-fence';

describe('LprOutboxService', () => {
  beforeEach(() => { jest.spyOn(tenantFence, 'withLprTenantWrite').mockImplementation(async (_db, _tenant, operation) => operation(undefined as never)); });
  afterEach(() => { jest.restoreAllMocks(); });
  function createService() {
    const created: unknown[] = [];
    const model = {
      create: jest.fn(async (rows: unknown[]) => {
        created.push(...rows);
        return rows.map((row) => ({ toObject: () => row }));
      }),
    };
    return { service: new LprOutboxService(model as never), model, created };
  }

  it('appends tenant-scoped LPR write events as pending DB-backed outbox records', async () => {
    const { service, model, created } = createService();
    const occurredAt = new Date('2026-06-10T00:00:00.000Z');

    const record = await service.append({
      tenantId: 'tenant-a',
      eventType: 'lpr.vehicle-policy.changed',
      aggregateType: 'lpr.vehicle-policy',
      aggregateId: 'policy-1',
      occurredAt,
      payload: { policyId: 'policy-1', mode: 'monitor' },
      metadata: { source: 'lpr-service' },
    });

    expect(model.create).toHaveBeenCalledTimes(1);
    expect(record).toEqual(created[0]);
    expect(record).toMatchObject({
      tenantId: 'tenant-a',
      eventType: 'lpr.vehicle-policy.changed',
      aggregateType: 'lpr.vehicle-policy',
      aggregateId: 'policy-1',
      schemaVersion: 1,
      status: 'pending',
      attemptCount: 0,
      maxAttempts: 5,
      occurredAt,
      nextAttemptAt: occurredAt,
      payload: { policyId: 'policy-1', mode: 'monitor' },
      metadata: { source: 'lpr-service' },
    });
    expect(typeof (record as { eventId?: unknown }).eventId).toBe('string');
  });

  it('uses idempotency key as the primary append path for retry-safe LPR outbox records', async () => {
    const occurredAt = new Date('2026-06-10T00:00:00.000Z');
    const existingRecord = {
      eventId: 'event-1',
      tenantId: 'tenant-a',
      idempotencyKey: 'tenant-a:policy-1:v1',
      status: 'pending',
      toObject: () => ({
        eventId: 'event-1',
        tenantId: 'tenant-a',
        idempotencyKey: 'tenant-a:policy-1:v1',
        status: 'pending',
      }),
    };
    const exec = jest.fn().mockResolvedValue(existingRecord);
    const model = {
      create: jest.fn(),
      findOneAndUpdate: jest.fn(() => ({ exec })),
    };
    const service = new LprOutboxService(model as never);

    const record = await service.append({
      tenantId: ' tenant-a ',
      eventType: ' lpr.vehicle-policy.changed ',
      aggregateType: ' lpr.vehicle-policy ',
      aggregateId: ' policy-1 ',
      idempotencyKey: ' tenant-a:policy-1:v1 ',
      occurredAt,
      payload: { policyId: 'policy-1', mode: 'monitor' },
      metadata: { source: 'lpr-service' },
    });

    expect(model.create).not.toHaveBeenCalled();
    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', idempotencyKey: 'tenant-a:policy-1:v1' },
      {
        $setOnInsert: expect.objectContaining({
          tenantId: 'tenant-a',
          eventType: 'lpr.vehicle-policy.changed',
          aggregateType: 'lpr.vehicle-policy',
          aggregateId: 'policy-1',
          schemaVersion: 1,
          status: 'pending',
          attemptCount: 0,
          maxAttempts: 5,
          occurredAt,
          nextAttemptAt: occurredAt,
          payload: { policyId: 'policy-1', mode: 'monitor' },
          metadata: { source: 'lpr-service' },
          idempotencyKey: 'tenant-a:policy-1:v1',
        }),
      },
      {
        new: true,
        upsert: true,
        setDefaultsOnInsert: true,
        session: undefined,
      },
    );
    expect(record).toEqual({
      eventId: 'event-1',
      tenantId: 'tenant-a',
      idempotencyKey: 'tenant-a:policy-1:v1',
      status: 'pending',
    });
  });

  it('rejects missing tenant scope and payload', async () => {
    const { service } = createService();

    await expect(
      service.append({
        tenantId: '',
        eventType: 'lpr.vehicle-policy.changed',
        aggregateType: 'lpr.vehicle-policy',
        aggregateId: 'policy-1',
        payload: {},
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.append({
        tenantId: 'tenant-a',
        eventType: 'lpr.vehicle-policy.changed',
        aggregateType: 'lpr.vehicle-policy',
        aggregateId: 'policy-1',
        payload: undefined as never,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each([{ records: [] }, { records: [{ eventId: 'legacy-event' }] }])('reads an existing command with exact scope and a bound of two (%j)', async ({ records }) => {
    const exec = jest.fn().mockResolvedValue(records), lean = jest.fn(() => ({ exec }));
    const limit = jest.fn(() => ({ lean })), model = { find: jest.fn(() => ({ limit })), updateOne: jest.fn() };
    const service = new LprOutboxService(model as never);
    const scope = {
      tenantId: 'tenant-a', eventType: 'lpr.visit-session.decision.requested',
      aggregateType: 'lpr.visit-session', aggregateId: 'visit-1', idempotencyKey: 'original-key',
    };
    await expect(service.findExistingCommand(scope)).resolves.toEqual(records[0] ?? null);
    expect(model.find).toHaveBeenCalledWith(scope);
    expect(limit).toHaveBeenCalledWith(2);
    expect(model.updateOne).not.toHaveBeenCalled();
  });

  it.each([{ records: [{ eventId: 'event-1' }, { eventId: 'event-2' }] }, { records: [{ eventId: '' }] }])('refuses an ambiguous existing command instead of choosing a receipt (%j)', async ({ records }) => {
    const model = { find: jest.fn(() => ({ limit: () => ({ lean: () => ({ exec: async () => records }) }) })) };
    const service = new LprOutboxService(model as never);
    await expect(service.findExistingCommand({
      tenantId: 'tenant-a', eventType: 'lpr.visit-session.decision.requested',
      aggregateType: 'lpr.visit-session', aggregateId: 'visit-1', idempotencyKey: 'original-key',
    })).rejects.toBeInstanceOf(ConflictException);
  });

  it('claims only due summary facts and marks successful delivery published', async () => {
    const event = {
      eventId: 'fact-1',
      tenantId: 'tenant-a',
      eventType: 'lpr.analytics-summary-fact.v1',
      status: 'processing',
      attemptCount: 1,
      maxAttempts: 5,
      nextAttemptAt: new Date('2026-07-11T00:00:30.000Z'),
    };
    const exec = jest.fn().mockResolvedValue(event);
    const model = {
      aggregate: jest.fn(() => ({exec: jest.fn().mockResolvedValue([{_id:'row-1',tenantId:'tenant-a'}])})),
      findOneAndUpdate: jest.fn(() => ({ exec })),
      updateOne: jest.fn().mockReturnValue({exec: jest.fn().mockResolvedValue({ modifiedCount: 1 })}),
    };
    const service = new LprOutboxService(model as never);
    const now = new Date('2026-07-11T00:00:00.000Z');

    await expect(service.claimPendingAnalyticsSummaryFact(now)).resolves.toBe(event);
    await service.markPublished(event as never, now);

    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      {
        eventType: 'lpr.analytics-summary-fact.v1',
        _id: 'row-1', tenantId: 'tenant-a',
        $or: [
          { status: 'pending', nextAttemptAt: { $lte: now } },
        ],
      },
      {
        $set: {
          status: 'processing',
          nextAttemptAt: new Date('2026-07-11T00:00:30.000Z'),
        },
        $inc: { attemptCount: 1 },
      },
      { new: true, lean: true, session: undefined },
    );
    expect(model.updateOne).toHaveBeenCalledWith(
      {
        eventId: 'fact-1',
        tenantId: 'tenant-a',
        status: 'processing',
        attemptCount: 1,
        nextAttemptAt: { $eq: event.nextAttemptAt, $gt: now },
      },
      {
        $set: { status: 'published', publishedAt: now },
        $unset: { lastError: '', nextAttemptAt: '' },
      }, { session: undefined },
    );
  });

  it('holds unconfirmed summary delivery failures as unknown', async () => {
    jest.spyOn(tenantFence, 'withLprTenantWrite').mockImplementation(async (_db, _tenant, operation) => operation(undefined as never));
    const model = { updateOne: jest.fn().mockReturnValue({exec: jest.fn().mockResolvedValue({ modifiedCount: 1 })}) };
    const service = new LprOutboxService(model as never);
    const now = new Date('2026-07-11T00:00:00.000Z');
    const base = {
      eventId: 'fact-1',
      tenantId: 'tenant-a',
      maxAttempts: 5,
      nextAttemptAt: new Date('2026-07-11T00:00:30.000Z'),
    };

    await service.markDeliveryFailed(
      { ...base, attemptCount: 1 } as never,
      new Error('analytics unavailable'),
      now,
    );
    await service.markDeliveryFailed(
      { ...base, attemptCount: 5 } as never,
      new Error('analytics unavailable'),
      now,
    );

    expect(model.updateOne.mock.calls[0][0]).toEqual({
      eventId: 'fact-1',
      tenantId: 'tenant-a',
      status: 'processing',
      attemptCount: 1,
      nextAttemptAt: { $eq: base.nextAttemptAt, $gt: now },
    });
    expect(model.updateOne.mock.calls[1][0]).toEqual({
      eventId: 'fact-1',
      tenantId: 'tenant-a',
      status: 'processing',
      attemptCount: 5,
      nextAttemptAt: { $eq: base.nextAttemptAt, $gt: now },
    });
    expect(model.updateOne.mock.calls[0][1].$set).toMatchObject({
      status: 'unknown',
      lastError: 'analytics unavailable',
    });
    expect(model.updateOne.mock.calls[1][1].$set).toMatchObject({
      status: 'unknown',
      lastError: 'analytics unavailable',
    });
  });
});
