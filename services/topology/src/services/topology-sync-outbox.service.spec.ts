jest.mock('./topology-sync-notice', () => ({
  publishDirectAiTopologyNotice: jest.fn(),
  publishTopologySyncNotice: jest.fn(),
}));
import { publishDirectAiTopologyNotice, publishTopologySyncNotice } from './topology-sync-notice';
import type { ClientSession, Model } from 'mongoose';
import { AgentEntity } from '../models/agent.model';
import type { CameraCalibrationEntity } from '../models/camera-calibration.model';
import { SyncCounterEntity } from '../models/sync-counter.model';
import { TopologySyncEventEntity } from '../models/topology-sync-event.model';
import { TopologySyncOutboxService } from './topology-sync-outbox.service';

const emptyModel = <T>() => ({}) as unknown as Model<T>;

describe('TopologySyncOutboxService', () => {
  const originalEnv = process.env.TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK;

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

describe('topology post-commit wake', () => {
  const previous = process.env.TOPOLOGY_SYNC_MQTT_ENABLED;
  afterEach(() => {
    if (previous === undefined) delete process.env.TOPOLOGY_SYNC_MQTT_ENABLED;
    else process.env.TOPOLOGY_SYNC_MQTT_ENABLED = previous;
    jest.clearAllMocks();
  });
  it('notifies after commit and keeps publication failure non-fatal', async () => {
    process.env.TOPOLOGY_SYNC_MQTT_ENABLED = 'true';
    let committed = false;
    const session = {
      withTransaction: async (f: () => Promise<void>) => {
        await f();
        committed = true;
      },
      endSession: jest.fn(),
    };
    const source = {
      loadAiWakeAssociations: jest.fn(async () => {
        expect(committed).toBe(true);
        return [{ tenantId: 'tenant-a', family: 'topology' }, { tenantId: 'tenant-a' }];
      }),
    };
    (publishTopologySyncNotice as jest.Mock).mockRejectedValueOnce(new Error('broker unavailable'));
    const service = new TopologySyncOutboxService(
      { db: { startSession: async () => session } } as unknown as Model<TopologySyncEventEntity>,
      emptyModel<SyncCounterEntity>(),
      emptyModel<AgentEntity>(),
      source as unknown as NonNullable<ConstructorParameters<typeof TopologySyncOutboxService>[3]>,
    );
    await expect(
      service.withTransaction('test', async (s) => {
        (
          service as unknown as { pendingNotices: WeakMap<ClientSession, Set<string>> }
        ).pendingNotices
          .get(s as ClientSession)
          ?.add('tenant-a');
        return 'committed';
      }),
    ).resolves.toBe('committed');
    expect(source.loadAiWakeAssociations).toHaveBeenCalledWith('tenant-a', 'topology');
    expect(publishTopologySyncNotice).toHaveBeenCalledTimes(1);
  });
  it('does not publish a rolled-back change', async () => {
    process.env.TOPOLOGY_SYNC_MQTT_ENABLED = 'true';
    const session = {
      withTransaction: async (f: () => Promise<void>) => {
        await f();
        throw new Error('abort');
      },
      endSession: jest.fn(),
    };
    const source = { loadAiWakeAssociations: jest.fn() };
    const service = new TopologySyncOutboxService(
      { db: { startSession: async () => session } } as unknown as Model<TopologySyncEventEntity>,
      emptyModel<SyncCounterEntity>(),
      emptyModel<AgentEntity>(),
      source as unknown as NonNullable<ConstructorParameters<typeof TopologySyncOutboxService>[3]>,
    );
    await expect(
      service.withTransaction('test', async (s) => {
        (
          service as unknown as { pendingNotices: WeakMap<ClientSession, Set<string>> }
        ).pendingNotices
          .get(s as ClientSession)
          ?.add('tenant-a');
      }),
    ).rejects.toThrow('abort');
    expect(source.loadAiWakeAssociations).not.toHaveBeenCalled();
  });
});

describe('direct AI calibration notices', () => {
  const enabled = process.env.AI_CLIENT_MQTT_ENABLED;
  const legacy = process.env.TOPOLOGY_SYNC_MQTT_ENABLED;

  afterEach(() => {
    if (enabled === undefined) delete process.env.AI_CLIENT_MQTT_ENABLED;
    else process.env.AI_CLIENT_MQTT_ENABLED = enabled;
    if (legacy === undefined) delete process.env.TOPOLOGY_SYNC_MQTT_ENABLED;
    else process.env.TOPOLOGY_SYNC_MQTT_ENABLED = legacy;
    jest.clearAllMocks();
  });

  it.each(['commit', 'abort', 'fallback'] as const)('uses the registry ID for a committed calibration (%s)', async (mode) => {
    process.env.AI_CLIENT_MQTT_ENABLED = 'true';
    process.env.TOPOLOGY_SYNC_MQTT_ENABLED = 'false';
    const route = { tenantId: 'tenant-a', scopeRef: 'registry-a', family: 'topology' };
    const loadDirectAiTopologyRoutes = jest.fn().mockResolvedValue([route]);
    const session = {
      withTransaction: async (operation: () => Promise<void>) => {
        await operation();
        expect(loadDirectAiTopologyRoutes).not.toHaveBeenCalled();
        if (mode === 'abort') throw new Error('abort');
      },
      endSession: jest.fn(),
    } as unknown as ClientSession;
    const create = jest.fn().mockResolvedValue([]);
    const findOneAndUpdate = jest.fn().mockReturnValue({
      lean: () => ({ exec: async () => ({ nextSeq: 1 }) }),
    });
    const service = new TopologySyncOutboxService(
      { create, db: { startSession: async () => session } } as unknown as Model<TopologySyncEventEntity>,
      { findOneAndUpdate } as unknown as Model<SyncCounterEntity>,
      emptyModel<AgentEntity>(),
      { loadDirectAiTopologyRoutes } as unknown as NonNullable<ConstructorParameters<typeof TopologySyncOutboxService>[3]>,
    );
    const calibration = {
      id: 'calibration-a', tenantId: 'tenant-a', registryId: 'registry-a', cameraId: 'alias-a',
      status: 'published', calibrationVersion: 2, frame: { streamVariant: 'hd_ai', width: 640, height: 480 },
    } as CameraCalibrationEntity;

    const append = (session: ClientSession | null) => service.appendCameraCalibrationUpsert(session, 'tenant-a', calibration);
    const result = mode === 'fallback' ? append(null) : service.withTransaction('publish calibration', append);
    if (mode === 'abort') {
      await expect(result).rejects.toThrow('abort');
      expect(loadDirectAiTopologyRoutes).not.toHaveBeenCalled();
      expect(publishDirectAiTopologyNotice).not.toHaveBeenCalled();
    } else {
      await expect(result).resolves.toBe(1);
      expect(loadDirectAiTopologyRoutes).toHaveBeenCalledTimes(1);
      expect(loadDirectAiTopologyRoutes).toHaveBeenCalledWith('tenant-a', 'registry-a');
      expect(publishDirectAiTopologyNotice).toHaveBeenCalledWith(route);
    }
  });
});
