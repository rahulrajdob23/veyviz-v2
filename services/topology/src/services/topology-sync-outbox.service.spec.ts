import type { ClientSession, Model } from 'mongoose';
import { AgentEntity } from '../models/agent.model';
import { SyncCounterEntity } from '../models/sync-counter.model';
import { TopologySyncEventEntity } from '../models/topology-sync-event.model';
import { TopologySyncOutboxService } from './topology-sync-outbox.service';

describe('TopologySyncOutboxService', () => {
  const originalEnv = process.env.TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK;

  const emptyModel = <T>() => ({}) as unknown as Model<T>;

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK;
    } else {
      process.env.TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK = originalEnv;
    }
    jest.restoreAllMocks();
  });

  it('uses Mongo transactions by default', async () => {
    delete process.env.TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK;
    const withTransaction = jest.fn(async (operation: () => Promise<void>) => operation());
    const endSession = jest.fn();
    const session = { withTransaction, endSession } as unknown as ClientSession;
    const startSession = jest.fn().mockResolvedValue(session);
    const service = new TopologySyncOutboxService(
      { db: { startSession } } as unknown as Model<TopologySyncEventEntity>,
      emptyModel<SyncCounterEntity>(),
      emptyModel<AgentEntity>(),
    );

    await service.withTransaction('site upsert', async (session) => {
      expect(session).toBeTruthy();
      return 'ok';
    });

    expect(startSession).toHaveBeenCalledTimes(1);
    expect(withTransaction).toHaveBeenCalledTimes(1);
    expect(endSession).toHaveBeenCalledTimes(1);
  });

  it('uses explicit non-transactional fallback only when enabled', async () => {
    process.env.TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK = 'true';
    const startSession = jest.fn();
    const service = new TopologySyncOutboxService(
      { db: { startSession } } as unknown as Model<TopologySyncEventEntity>,
      emptyModel<SyncCounterEntity>(),
      emptyModel<AgentEntity>(),
    );

    const result = await service.withTransaction('site upsert', async (session) => {
      expect(session).toBeNull();
      return 'ok';
    });

    expect(result).toBe('ok');
    expect(startSession).not.toHaveBeenCalled();
  });
});
