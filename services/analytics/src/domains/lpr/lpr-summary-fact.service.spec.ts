import { BadRequestException } from '@nestjs/common';
import { LprSummaryFactService } from './lpr-summary-fact.service';

describe('LprSummaryFactService', () => {
  const fact = {
    factId: 'fact-1',
    factType: 'lpr.analytics-summary-fact.v1',
    schemaVersion: 1,
    tenantId: 'tenant-a',
    sourceService: 'lpr-service',
    consumerService: 'analytics-service',
    occurredAt: '2026-07-11T00:00:00.000Z',
    causationEventId: 'event-1',
    idempotencyKey: 'lpr:analytics-summary:v1:tenant-a:event-1',
    aggregate: { type: 'lpr.recognition', id: 'recognition-1' },
    summary: { command: 'lpr.recognitions.ingest', materialized: true },
  };

  it('stores a tenant-scoped summary fact idempotently', async () => {
    const model = { updateOne: jest.fn().mockResolvedValue({ upsertedCount: 1 }) };
    const service = new LprSummaryFactService(model as never);

    await expect(service.ingest('tenant-a', fact)).resolves.toEqual({
      accepted: true,
      replayed: false,
      factId: 'fact-1',
      tenantId: 'tenant-a',
    });
    expect(model.updateOne).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-a',
        idempotencyKey: 'lpr:analytics-summary:v1:tenant-a:event-1',
      },
      { $setOnInsert: expect.objectContaining(fact) },
      { upsert: true },
    );
  });

  it('rejects cross-tenant and unsupported facts before storage', async () => {
    const model = { updateOne: jest.fn() };
    const service = new LprSummaryFactService(model as never);

    await expect(service.ingest('tenant-b', fact)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.ingest('tenant-a', { ...fact, schemaVersion: 2 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(model.updateOne).not.toHaveBeenCalled();
  });

  it('returns tenant-scoped readback status without exposing fact payloads', async () => {
    const lean = jest.fn().mockResolvedValue({ occurredAt: fact.occurredAt });
    const select = jest.fn(() => ({ lean }));
    const sort = jest.fn(() => ({ select }));
    const model = {
      countDocuments: jest.fn().mockResolvedValue(3),
      findOne: jest.fn(() => ({ sort })),
    };
    const service = new LprSummaryFactService(model as never);

    await expect(service.readStatus('tenant-a')).resolves.toEqual({
      tenantId: 'tenant-a',
      factCount: 3,
      latestOccurredAt: fact.occurredAt,
    });
    expect(model.countDocuments).toHaveBeenCalledWith({ tenantId: 'tenant-a' });
    expect(model.findOne).toHaveBeenCalledWith({ tenantId: 'tenant-a' });
  });
});
