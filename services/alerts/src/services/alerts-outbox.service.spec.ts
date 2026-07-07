import { BadRequestException } from '@nestjs/common';
import { AlertsOutboxService } from './alerts-outbox.service';

describe('AlertsOutboxService', () => {
  function createService() {
    const created: unknown[] = [];
    const model = {
      create: jest.fn(async (rows: unknown[]) => {
        created.push(...rows);
        return rows.map((row) => ({ toObject: () => row }));
      }),
    };
    return { service: new AlertsOutboxService(model as never), model, created };
  }

  it('appends tenant-scoped alert side-effect events as pending DB-backed outbox records', async () => {
    const { service, model, created } = createService();
    const occurredAt = new Date('2026-06-10T00:00:00.000Z');

    const record = await service.append({
      tenantId: 'tenant-a',
      eventType: 'alerts.notification.requested',
      aggregateType: 'alert',
      aggregateId: 'alert-1',
      occurredAt,
      payload: { alertId: 'alert-1', channel: 'email' },
      metadata: { source: 'alerts-service' },
    });

    expect(model.create).toHaveBeenCalledTimes(1);
    expect(record).toEqual(created[0]);
    expect(record).toMatchObject({
      tenantId: 'tenant-a',
      eventType: 'alerts.notification.requested',
      aggregateType: 'alert',
      aggregateId: 'alert-1',
      schemaVersion: 1,
      status: 'pending',
      attemptCount: 0,
      maxAttempts: 5,
      occurredAt,
      nextAttemptAt: occurredAt,
      payload: { alertId: 'alert-1', channel: 'email' },
      metadata: { source: 'alerts-service' },
    });
    expect(typeof (record as { eventId?: unknown }).eventId).toBe('string');
  });

  it('uses idempotency key as the primary append path for retry-safe outbox records', async () => {
    const occurredAt = new Date('2026-06-10T00:00:00.000Z');
    const existingRecord = {
      eventId: 'event-1',
      tenantId: 'tenant-a',
      idempotencyKey: 'tenant-a:alert-1:notify',
      status: 'pending',
      toObject: () => ({
        eventId: 'event-1',
        tenantId: 'tenant-a',
        idempotencyKey: 'tenant-a:alert-1:notify',
        status: 'pending',
      }),
    };
    const exec = jest.fn().mockResolvedValue(existingRecord);
    const model = {
      create: jest.fn(),
      findOneAndUpdate: jest.fn(() => ({ exec })),
    };
    const service = new AlertsOutboxService(model as never);

    const record = await service.append({
      tenantId: ' tenant-a ',
      eventType: ' alerts.notification.requested ',
      aggregateType: ' alert ',
      aggregateId: ' alert-1 ',
      idempotencyKey: ' tenant-a:alert-1:notify ',
      occurredAt,
      payload: { alertId: 'alert-1', channel: 'email' },
      metadata: { source: 'alerts-service' },
    });

    expect(model.create).not.toHaveBeenCalled();
    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', idempotencyKey: 'tenant-a:alert-1:notify' },
      {
        $setOnInsert: expect.objectContaining({
          tenantId: 'tenant-a',
          eventType: 'alerts.notification.requested',
          aggregateType: 'alert',
          aggregateId: 'alert-1',
          schemaVersion: 1,
          status: 'pending',
          attemptCount: 0,
          maxAttempts: 5,
          occurredAt,
          nextAttemptAt: occurredAt,
          payload: { alertId: 'alert-1', channel: 'email' },
          metadata: { source: 'alerts-service' },
          idempotencyKey: 'tenant-a:alert-1:notify',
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
      idempotencyKey: 'tenant-a:alert-1:notify',
      status: 'pending',
    });
  });

  it('rejects missing tenant scope and payload', async () => {
    const { service } = createService();

    await expect(
      service.append({
        tenantId: '',
        eventType: 'alerts.notification.requested',
        aggregateType: 'alert',
        aggregateId: 'alert-1',
        payload: {},
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.append({
        tenantId: 'tenant-a',
        eventType: 'alerts.notification.requested',
        aggregateType: 'alert',
        aggregateId: 'alert-1',
        payload: undefined as never,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
