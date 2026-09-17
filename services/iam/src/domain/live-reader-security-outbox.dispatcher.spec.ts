import { LiveReaderSecurityOutboxDispatcher } from './live-reader-security-outbox.dispatcher';
import type { LiveReaderSecurityOutboxEntity } from '../models/live-reader-security-outbox.model';

describe('LiveReaderSecurityOutboxDispatcher', () => {
  it('claims oldest-first, publishes durable Stream, drains Signaling, and conditionally acks', async () => {
    const model = modelMock([row('event-a', 'tenant-a')]);
    const transport = {
      appendDurableRedisStream: jest.fn().mockResolvedValue(undefined),
      drainSignalingReaders: jest.fn().mockResolvedValue(undefined),
    };
    const dispatcher = new LiveReaderSecurityOutboxDispatcher(model as never, transport);

    await expect(dispatcher.dispatchOne(new Date('2026-07-17T00:00:01Z'))).resolves.toEqual({
      status: 'acked',
      eventId: 'event-a',
    });

    expect(model.findOneAndUpdate.mock.calls[0][2]).toEqual(
      expect.objectContaining({ sort: { occurredAt: 1, authzVersion: 1, eventId: 1 } }),
    );
    expect(transport.appendDurableRedisStream.mock.invocationCallOrder[0]).toBeLessThan(
      transport.drainSignalingReaders.mock.invocationCallOrder[0],
    );
    expect(model.updateOne).toHaveBeenLastCalledWith(
      expect.objectContaining({ eventId: 'event-a', status: 'claimed' }),
      expect.objectContaining({ $set: expect.objectContaining({ status: 'acked' }) }),
    );
  });

  it('retries idempotently after a crash/failure between Stream append and drain', async () => {
    const event = row('event-retry', 'tenant-a');
    const model = modelMock([event, event]);
    const transport = {
      appendDurableRedisStream: jest.fn().mockResolvedValue(undefined),
      drainSignalingReaders: jest
        .fn()
        .mockRejectedValueOnce(new Error('signaling unavailable'))
        .mockResolvedValueOnce(undefined),
    };
    const dispatcher = new LiveReaderSecurityOutboxDispatcher(model as never, transport);

    await expect(dispatcher.dispatchOne(new Date('2026-07-17T00:00:01Z'))).resolves.toEqual(
      expect.objectContaining({ status: 'retry', eventId: 'event-retry' }),
    );
    await expect(dispatcher.dispatchOne(new Date('2026-07-17T00:01:01Z'))).resolves.toEqual({
      status: 'acked',
      eventId: 'event-retry',
    });
    expect(transport.appendDurableRedisStream).toHaveBeenCalledTimes(2);
    expect(
      transport.appendDurableRedisStream.mock.calls.map(([published]) => published.eventId),
    ).toEqual(['event-retry', 'event-retry']);
  });

  it('recovers expired claims and preserves tenant identity on every event', async () => {
    const model = modelMock([]);
    model.updateMany.mockReturnValue(execResult({ modifiedCount: 2 }));
    const dispatcher = new LiveReaderSecurityOutboxDispatcher(model as never, undefined);

    await expect(dispatcher.recoverExpiredClaims(new Date('2026-07-17T00:00:01Z'))).resolves.toBe(
      2,
    );
    await expect(dispatcher.dispatchOne()).resolves.toEqual({ status: 'idle' });
    expect(model.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'claimed' }),
      expect.objectContaining({ $set: expect.objectContaining({ status: 'pending' }) }),
    );
  });

  // C8/F2. Nest starts every provider's onModuleInit concurrently
  // (@nestjs/core@10.4.20 hooks/on-module-init.hook.js:22 and :43), so this hook has to gate
  // itself on the transaction-path guard rather than trust registration order.
  it('waits for the Mongo transaction-path guard before recovering claims, and writes nothing when it refuses', async () => {
    const model = modelMock([]);
    const securityOutbox = {
      verifyTransactionPathOnce: jest
        .fn()
        .mockRejectedValue(new Error('iam_mongo_transactions_unsupported')),
    };
    const dispatcher = new LiveReaderSecurityOutboxDispatcher(
      model as never,
      undefined,
      securityOutbox as never,
    );

    await expect(dispatcher.onModuleInit()).rejects.toThrow('iam_mongo_transactions_unsupported');
    expect(securityOutbox.verifyTransactionPathOnce).toHaveBeenCalledTimes(1);
    expect(model.updateMany).not.toHaveBeenCalled();

    dispatcher.onModuleDestroy();
  });
});

function row(eventId: string, tenantId: string): LiveReaderSecurityOutboxEntity {
  return {
    eventId,
    version: 1,
    type: 'iam.live-reader.tenant-sessions-revoked.v1',
    tenantId,
    occurredAt: new Date('2026-07-17T00:00:00Z'),
    authzVersion: 42,
    reason: 'admin_tenant_sessions_logout',
    status: 'claimed',
    attempts: 1,
    nextAttemptAt: new Date('2026-07-17T00:00:00Z'),
  };
}

function modelMock(rows: LiveReaderSecurityOutboxEntity[]) {
  const findOneAndUpdate = jest.fn();
  rows.forEach((value) => findOneAndUpdate.mockReturnValueOnce(leanExec(value)));
  findOneAndUpdate.mockReturnValue(leanExec(null));
  return {
    findOneAndUpdate,
    updateOne: jest.fn().mockReturnValue(execResult({ modifiedCount: 1 })),
    updateMany: jest.fn().mockReturnValue(execResult({ modifiedCount: 0 })),
  };
}

function leanExec(value: unknown) {
  return { lean: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(value) }) };
}

function execResult(value: unknown) {
  return { exec: jest.fn().mockResolvedValue(value) };
}
