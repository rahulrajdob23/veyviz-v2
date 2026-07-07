import { BadRequestException } from '@nestjs/common';
import { LprOutboxService } from './lpr-outbox.service';

describe('LprOutboxService', () => {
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
});
