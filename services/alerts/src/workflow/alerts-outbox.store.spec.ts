import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';

import { ALERTS_OUTBOX_MODEL, AlertsOutboxStore } from './alerts-outbox.store';

describe('AlertsOutboxStore', () => {
  it('enqueues tenant-scoped pending workflow events without secret material', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'outbox-1' });
    const moduleRef = await Test.createTestingModule({
      providers: [
        AlertsOutboxStore,
        {
          provide: getModelToken(ALERTS_OUTBOX_MODEL),
          useValue: { create },
        },
      ],
    }).compile();

    const store = moduleRef.get(AlertsOutboxStore);
    await store.enqueue({
      tenantId: 'tenant-a',
      eventType: 'alerts.notification.requested',
      aggregateId: 'alert-1',
      payload: { alertId: 'alert-1', delivery: 'metadata-only' },
    });

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        eventType: 'alerts.notification.requested',
        aggregateId: 'alert-1',
        payload: { alertId: 'alert-1', delivery: 'metadata-only' },
        status: 'pending',
        attemptCount: 0,
      }),
    );
  });

  it('heals a missing logical workflow row once and reuses it on retry', async () => {
    const exec = jest
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ _id: 'row-1' });
    const query = {
      sort: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec,
    };
    const create = jest
      .fn()
      .mockResolvedValue({ toObject: () => ({ _id: 'row-1' }) });
    const moduleRef = await Test.createTestingModule({
      providers: [
        AlertsOutboxStore,
        {
          provide: getModelToken(ALERTS_OUTBOX_MODEL),
          useValue: { findOne: jest.fn().mockReturnValue(query), create },
        },
      ],
    }).compile();
    const store = moduleRef.get(AlertsOutboxStore);
    const input = {
      tenantId: 'tenant-a',
      eventType: 'alerts.watchlist.match.requested.v1',
      aggregateId: 'alert-1',
      payload: { alertId: 'alert-1' },
    };
    await expect(store.ensureEnqueued(input)).resolves.toMatchObject({
      created: true,
    });
    await expect(store.ensureEnqueued(input)).resolves.toMatchObject({
      created: false,
    });
    expect(create).toHaveBeenCalledTimes(1);
  });
  it('summarizes dispatcher health with read-only count queries', async () => {
    const countDocuments = jest
      .fn()
      .mockReturnValueOnce({ exec: jest.fn().mockResolvedValue(3) })
      .mockReturnValueOnce({ exec: jest.fn().mockResolvedValue(1) })
      .mockReturnValueOnce({ exec: jest.fn().mockResolvedValue(9) })
      .mockReturnValueOnce({ exec: jest.fn().mockResolvedValue(2) })
      .mockReturnValueOnce({ exec: jest.fn().mockResolvedValue(4) });
    const moduleRef = await Test.createTestingModule({
      providers: [
        AlertsOutboxStore,
        {
          provide: getModelToken(ALERTS_OUTBOX_MODEL),
          useValue: { countDocuments },
        },
      ],
    }).compile();

    const now = new Date('2026-06-11T12:00:00.000Z');
    const summary = await moduleRef
      .get(AlertsOutboxStore)
      .readDispatcherHealth(now);

    expect(summary).toEqual({
      statusCounts: {
        pending: 3,
        claimed: 1,
        published: 9,
        failed: 2,
      },
      duePendingCount: 4,
    });
    expect(countDocuments).toHaveBeenNthCalledWith(1, { status: 'pending' });
    expect(countDocuments).toHaveBeenNthCalledWith(5, {
      status: 'pending',
      $or: [
        { nextAttemptAt: { $lte: now } },
        { nextAttemptAt: { $exists: false } },
      ],
    });
  });

  it('atomically claims bounded due events only from pending status', async () => {
    const exec = jest
      .fn()
      .mockResolvedValueOnce({ _id: 'outbox-1', status: 'claimed' })
      .mockResolvedValueOnce(null);
    const findOneAndUpdate = jest.fn(() => ({ exec }));
    const moduleRef = await Test.createTestingModule({
      providers: [
        AlertsOutboxStore,
        {
          provide: getModelToken(ALERTS_OUTBOX_MODEL),
          useValue: { findOneAndUpdate },
        },
      ],
    }).compile();

    const now = new Date('2026-06-10T00:00:00.000Z');
    const claimed = await moduleRef.get(AlertsOutboxStore).claimDue(500, now);

    expect(claimed).toEqual([{ _id: 'outbox-1', status: 'claimed' }]);
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      {
        tenantId: { $type: 'string', $ne: '' },
        status: 'pending',
        $or: [
          { nextAttemptAt: { $lte: now } },
          { nextAttemptAt: { $exists: false } },
        ],
      },
      {
        $set: {
          status: 'claimed',
          claimToken: expect.any(String),
          claimedAt: now,
          claimExpiresAt: new Date('2026-06-10T00:01:00.000Z'),
        },
        $inc: { attemptCount: 1 },
      },
      {
        new: true,
        sort: { nextAttemptAt: 1, createdAt: 1 },
        lean: true,
      },
    );
    expect(findOneAndUpdate).toHaveBeenCalledTimes(2);
  });

  it('claims only due alert-created rows and holds an isolated fixture before Mobile projection', async () => {
    const ordinary = { _id: 'outbox-alert-1', tenantId: 'tenant-a', aggregateId: 'ordinary-event' };
    const fixture = { _id: 'outbox-alert-2', tenantId: 'tenant-a', aggregateId: 'isolated-event' };
    const exists = jest.fn((filter: {id: string}) => ({ exec: async () => filter.id === fixture.aggregateId ? {_id:'fixture'} : null }));
    const exec = jest
      .fn()
      .mockResolvedValueOnce(fixture)
      .mockResolvedValueOnce(ordinary)
      .mockResolvedValueOnce(null);
    const findOneAndUpdate = jest.fn(() => ({ exec }));
    const moduleRef = await Test.createTestingModule({
      providers: [
        AlertsOutboxStore,
        {
          provide: getModelToken(ALERTS_OUTBOX_MODEL),
          useValue: { findOneAndUpdate, db: { model: () => ({ exists }) } },
        },
      ],
    }).compile();
    const now = new Date('2026-07-17T00:00:00.000Z');

    await expect(
      moduleRef.get(AlertsOutboxStore).claimDueAlertCreated(5, now),
    ).resolves.toEqual([ordinary]);
    expect(exists).toHaveBeenCalledWith({ tenantId: fixture.tenantId, id: fixture.aggregateId,
      ticketingNotificationIsolation: { $exists: true } });
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      {
        tenantId: { $type: 'string', $ne: '' },
        eventType: {
          $in: ['alerts.alert.created.v1', 'alerts.alert.created'],
        },
        status: 'pending',
        $or: [
          { nextAttemptAt: { $lte: now } },
          { nextAttemptAt: { $exists: false } },
        ],
      },
      {
        $set: {
          status: 'claimed',
          claimToken: expect.any(String),
          claimedAt: now,
          claimExpiresAt: new Date('2026-07-17T00:01:00.000Z'),
        },
        $inc: { attemptCount: 1 },
      },
      { new: true, sort: { nextAttemptAt: 1, createdAt: 1 }, lean: true },
    );
  });

  it('recovers only stale claimed alert-created rows for retry', async () => {
    const updateMany = jest.fn().mockResolvedValue({ modifiedCount: 1 });
    const moduleRef = await Test.createTestingModule({
      providers: [
        AlertsOutboxStore,
        {
          provide: getModelToken(ALERTS_OUTBOX_MODEL),
          useValue: { updateMany },
        },
      ],
    }).compile();
    const now = new Date('2026-07-17T00:02:00.000Z');

    await moduleRef
      .get(AlertsOutboxStore)
      .recoverStaleAlertCreatedClaims(now, 60_000);
    expect(updateMany).toHaveBeenCalledWith(
      {
        eventType: {
          $in: ['alerts.alert.created.v1', 'alerts.alert.created'],
        },
        status: 'claimed',
        $or: [
          { claimExpiresAt: { $lte: now } },
          {
            claimExpiresAt: { $exists: false },
            updatedAt: { $lte: new Date('2026-07-17T00:01:00.000Z') },
          },
        ],
      },
      {
        $set: {
          status: 'pending',
          nextAttemptAt: now,
          lastError: 'notification projection claim lease expired',
        },
        $unset: { claimToken: '', claimedAt: '', claimExpiresAt: '' },
      },
    );
  });

  it('marks claimed events as published with tenant-qualified identity', async () => {
    const updateOne = jest.fn().mockResolvedValue({ modifiedCount: 1 });
    const moduleRef = await Test.createTestingModule({
      providers: [
        AlertsOutboxStore,
        {
          provide: getModelToken(ALERTS_OUTBOX_MODEL),
          useValue: { updateOne },
        },
      ],
    }).compile();

    const publishedAt = new Date('2026-06-10T00:01:00.000Z');
    await moduleRef.get(AlertsOutboxStore).markPublished(
      {
        _id: 'outbox-1',
        tenantId: 'tenant-a',
        claimToken: 'claim-token-current-worker',
      },
      publishedAt,
    );

    expect(updateOne).toHaveBeenCalledWith(
      {
        _id: 'outbox-1',
        tenantId: 'tenant-a',
        status: 'claimed',
        claimToken: 'claim-token-current-worker',
      },
      {
        $set: { status: 'published', publishedAt },
        $unset: {
          lastError: '',
          nextAttemptAt: '',
          claimToken: '',
          claimedAt: '',
          claimExpiresAt: '',
        },
      },
    );
  });

  it('runs live proof only against an isolated metadata proof row', async () => {
    const proofRow = {
      _id: 'runtime-alert-proof',
      tenantId: 'qa-runtime-proof-alerts-12k',
      eventType: 'alerts.workflow.runtime-dispatch-proof',
      aggregateId: 'alerts-runtime-dispatch-1781222400000',
      payload: {},
      attemptCount: 1,
      maxAttempts: 8,
    };
    const exec = jest.fn().mockResolvedValue(proofRow);
    const findOneAndUpdate = jest.fn(() => ({ exec }));
    const create = jest.fn().mockResolvedValue(proofRow);
    const updateOne = jest.fn().mockResolvedValue({ modifiedCount: 1 });
    const deleteMany = jest.fn().mockResolvedValue({ deletedCount: 1 });
    const moduleRef = await Test.createTestingModule({
      providers: [
        AlertsOutboxStore,
        {
          provide: getModelToken(ALERTS_OUTBOX_MODEL),
          useValue: { create, findOneAndUpdate, updateOne, deleteMany },
        },
      ],
    }).compile();
    const now = new Date('2026-06-12T00:00:00.000Z');

    const proof = await moduleRef
      .get(AlertsOutboxStore)
      .runLiveDispatcherProof({ limit: 10, now });

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'qa-runtime-proof-alerts-12k',
        eventType: 'alerts.workflow.runtime-dispatch-proof',
        aggregateId: 'alerts-runtime-dispatch-1781222400000',
        payload: expect.objectContaining({
          proofKind: 'phase-12k-alerts-runtime-dispatch',
          customerData: false,
        }),
      }),
    );
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      {
        tenantId: 'qa-runtime-proof-alerts-12k',
        eventType: 'alerts.workflow.runtime-dispatch-proof',
        aggregateId: 'alerts-runtime-dispatch-1781222400000',
        status: 'pending',
        'payload.proofKind': 'phase-12k-alerts-runtime-dispatch',
        'payload.customerData': false,
      },
      { $set: { status: 'claimed' }, $inc: { attemptCount: 1 } },
      { new: true, lean: true },
    );
    expect(JSON.stringify(findOneAndUpdate.mock.calls)).not.toContain(
      'alerts.alert.created',
    );
    expect(updateOne).toHaveBeenCalledTimes(1);
    expect(deleteMany).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'alerts.workflow.runtime-dispatch-proof',
        'payload.customerData': false,
      }),
    );
    expect(proof).toEqual({
      status: 'pass',
      claimedCount: 1,
      publishedCount: 1,
      failedCount: 0,
      replayedCount: 0,
      eventIdHashes: [expect.stringMatching(/^[a-f0-9]{16}$/)],
      payloadPersistedAsDigestOnly: true,
      tenantDataExposed: false,
      secretValuesPrinted: false,
    });
  });

  it('runs a durable replay proof for failed real rows without exposing tenants', async () => {
    const updateMany = jest.fn().mockResolvedValue({ modifiedCount: 3 });
    const moduleRef = await Test.createTestingModule({
      providers: [
        AlertsOutboxStore,
        {
          provide: getModelToken(ALERTS_OUTBOX_MODEL),
          useValue: { updateMany },
        },
      ],
    }).compile();

    const dueAt = new Date('2026-06-12T00:03:00.000Z');
    const proof = await moduleRef.get(AlertsOutboxStore).runReplayFailedProof({
      tenantId: 'tenant-a',
      dueAt,
    });

    expect(updateMany).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-a',
        status: 'failed',
        eventType: { $ne: 'alerts.workflow.synthetic-dispatcher-proof' },
        'payload.synthetic': { $ne: true },
      },
      {
        $set: { status: 'pending', nextAttemptAt: dueAt },
        $unset: { lastError: '' },
      },
    );
    expect(proof).toEqual({
      status: 'pass',
      replayedCount: 3,
      tenantHash: expect.stringMatching(/^[a-f0-9]{16}$/),
      payloadPersistedAsDigestOnly: true,
      tenantDataExposed: false,
      secretValuesPrinted: false,
    });
    expect(JSON.stringify(proof)).not.toMatch(/tenant-a|tenantId|"payload":/i);
  });

  it('creates and cleans a metadata-only failed alert row when replay has no rows', async () => {
    const updateMany = jest
      .fn()
      .mockResolvedValueOnce({ modifiedCount: 0 })
      .mockResolvedValueOnce({ modifiedCount: 1 });
    const create = jest
      .fn()
      .mockResolvedValue({ _id: 'runtime-alert-replay-proof' });
    const deleteMany = jest.fn().mockResolvedValue({ deletedCount: 1 });
    const moduleRef = await Test.createTestingModule({
      providers: [
        AlertsOutboxStore,
        {
          provide: getModelToken(ALERTS_OUTBOX_MODEL),
          useValue: { create, updateMany, deleteMany },
        },
      ],
    }).compile();

    const dueAt = new Date('2026-06-12T00:03:00.000Z');
    const proof = await moduleRef.get(AlertsOutboxStore).runReplayFailedProof({
      tenantId: 'tenant-a',
      dueAt,
    });

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        eventType: 'alerts.workflow.runtime-replay-proof',
        payload: expect.objectContaining({
          proofKind: 'phase-12k-alerts-runtime-replay',
          synthetic: false,
          customerData: false,
        }),
        status: 'failed',
      }),
    );
    expect(deleteMany).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        eventType: 'alerts.workflow.runtime-replay-proof',
        'payload.proofKind': 'phase-12k-alerts-runtime-replay',
        'payload.customerData': false,
      }),
    );
    expect(proof.status).toBe('pass');
    expect(proof.replayedCount).toBe(1);
    expect(JSON.stringify(proof)).not.toMatch(/tenant-a|tenantId|"payload":/i);
  });

  it('runs a synthetic dispatcher proof without returning payload or tenant data', async () => {
    const create = jest.fn().mockResolvedValue({ _id: 'created-proof-id' });
    const exec = jest.fn().mockResolvedValue({
      _id: 'claimed-proof-id',
      tenantId: 'qa-synthetic-alerts-12k',
      status: 'claimed',
    });
    const findOneAndUpdate = jest.fn(() => ({ exec }));
    const updateOne = jest.fn().mockResolvedValue({ modifiedCount: 1 });
    const deleteMany = jest.fn().mockResolvedValue({ deletedCount: 1 });
    const moduleRef = await Test.createTestingModule({
      providers: [
        AlertsOutboxStore,
        {
          provide: getModelToken(ALERTS_OUTBOX_MODEL),
          useValue: { create, findOneAndUpdate, updateOne, deleteMany },
        },
      ],
    }).compile();

    const now = new Date('2026-06-11T12:00:00.000Z');
    const proof = await moduleRef
      .get(AlertsOutboxStore)
      .runSyntheticDispatcherProof(now);

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'qa-synthetic-alerts-12k',
        eventType: 'alerts.workflow.synthetic-dispatcher-proof',
        aggregateId: 'alerts-12k-1781179200000',
        payload: expect.objectContaining({
          proofKind: 'phase-12k-alerts-dispatcher',
          synthetic: true,
          customerData: false,
        }),
        status: 'pending',
        attemptCount: 0,
        nextAttemptAt: now,
      }),
    );
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'qa-synthetic-alerts-12k',
        eventType: 'alerts.workflow.synthetic-dispatcher-proof',
        aggregateId: 'alerts-12k-1781179200000',
        status: 'pending',
      }),
      {
        $set: { status: 'claimed' },
        $inc: { attemptCount: 1 },
      },
      {
        new: true,
        lean: true,
      },
    );
    expect(updateOne).toHaveBeenCalledWith(
      {
        _id: 'claimed-proof-id',
        tenantId: 'qa-synthetic-alerts-12k',
        status: 'claimed',
      },
      {
        $set: { status: 'published', publishedAt: now },
        $unset: {
          lastError: '',
          nextAttemptAt: '',
          claimToken: '',
          claimedAt: '',
          claimExpiresAt: '',
        },
      },
    );
    expect(deleteMany).toHaveBeenCalledWith({
      tenantId: 'qa-synthetic-alerts-12k',
      eventType: 'alerts.workflow.synthetic-dispatcher-proof',
      aggregateId: 'alerts-12k-1781179200000',
      'payload.synthetic': true,
      'payload.customerData': false,
    });
    expect(proof).toEqual({
      status: 'pass',
      eventIdHash: expect.stringMatching(/^[a-f0-9]{16}$/),
      aggregateIdHash: expect.stringMatching(/^[a-f0-9]{16}$/),
      createdCount: 1,
      claimedCount: 1,
      publishedCount: 1,
      cleanedCount: 1,
      payloadPersistedAsDigestOnly: true,
      tenantDataExposed: false,
      secretValuesPrinted: false,
    });
    expect(JSON.stringify(proof)).not.toMatch(
      /qa-synthetic-alerts-12k|alerts-12k-1781179200000|"payload":|claimed-proof-id/i,
    );
  });

  it('requeues failed claimed events with tenant-qualified identity until max attempts then marks terminal failure', async () => {
    const updateOne = jest.fn().mockResolvedValue({ modifiedCount: 1 });
    const moduleRef = await Test.createTestingModule({
      providers: [
        AlertsOutboxStore,
        {
          provide: getModelToken(ALERTS_OUTBOX_MODEL),
          useValue: { updateOne },
        },
      ],
    }).compile();

    const now = new Date('2026-06-10T00:02:00.000Z');
    const store = moduleRef.get(AlertsOutboxStore);
    await store.markFailed(
      {
        _id: 'outbox-1',
        tenantId: 'tenant-a',
        attemptCount: 2,
        maxAttempts: 5,
      },
      new Error('temporary broker outage'),
      now,
    );
    await store.markFailed(
      {
        _id: 'outbox-2',
        tenantId: 'tenant-b',
        attemptCount: 5,
        maxAttempts: 5,
      },
      new Error('permanent publish failure'),
      now,
    );

    expect(updateOne).toHaveBeenNthCalledWith(
      1,
      { _id: 'outbox-1', tenantId: 'tenant-a', status: 'claimed' },
      {
        $set: {
          status: 'pending',
          lastError: 'temporary broker outage',
          nextAttemptAt: new Date('2026-06-10T00:02:30.000Z'),
        },
        $unset: { claimToken: '', claimedAt: '', claimExpiresAt: '' },
      },
    );
    expect(updateOne).toHaveBeenNthCalledWith(
      2,
      { _id: 'outbox-2', tenantId: 'tenant-b', status: 'claimed' },
      {
        $set: {
          status: 'failed',
          lastError: 'permanent publish failure',
          nextAttemptAt: new Date('2026-06-10T00:02:00.000Z'),
        },
        $unset: { claimToken: '', claimedAt: '', claimExpiresAt: '' },
      },
    );
  });

  it('replays terminal failed events by returning them to pending with a due time', async () => {
    const updateMany = jest.fn().mockResolvedValue({ modifiedCount: 2 });
    const moduleRef = await Test.createTestingModule({
      providers: [
        AlertsOutboxStore,
        {
          provide: getModelToken(ALERTS_OUTBOX_MODEL),
          useValue: { updateMany },
        },
      ],
    }).compile();

    const dueAt = new Date('2026-06-10T00:03:00.000Z');
    await moduleRef.get(AlertsOutboxStore).replayFailed('tenant-a', dueAt);

    expect(updateMany).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', status: 'failed' },
      {
        $set: { status: 'pending', nextAttemptAt: dueAt },
        $unset: { lastError: '' },
      },
    );
  });

  it('still queries tenant-scoped pending due events for checker compatibility', async () => {
    const exec = jest.fn().mockResolvedValue(null);
    const findOneAndUpdate = jest.fn(() => ({ exec }));
    const moduleRef = await Test.createTestingModule({
      providers: [
        AlertsOutboxStore,
        {
          provide: getModelToken(ALERTS_OUTBOX_MODEL),
          useValue: { findOneAndUpdate },
        },
      ],
    }).compile();

    const now = new Date('2026-06-10T00:00:00.000Z');
    await moduleRef.get(AlertsOutboxStore).claimDue(1, now);

    const firstCall = findOneAndUpdate.mock.calls[0] as unknown[];
    expect(firstCall[0]).toEqual({
      tenantId: { $type: 'string', $ne: '' },
      status: 'pending',
      $or: [
        { nextAttemptAt: { $lte: now } },
        { nextAttemptAt: { $exists: false } },
      ],
    });
  });
});
