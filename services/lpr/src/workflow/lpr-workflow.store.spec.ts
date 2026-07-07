import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';

import { LPR_OUTBOX_MODEL, LPR_READ_MODEL_MODEL, LprWorkflowStore } from './lpr-workflow.store';

describe('LprWorkflowStore', () => {
  it('enqueues tenant-scoped LPR workflow events for DB-backed outbox adoption', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'outbox-1' });
    const moduleRef = await Test.createTestingModule({
      providers: [
        LprWorkflowStore,
        { provide: getModelToken(LPR_OUTBOX_MODEL), useValue: { create } },
        { provide: getModelToken(LPR_READ_MODEL_MODEL), useValue: { updateOne: jest.fn() } },
      ],
    }).compile();

    await moduleRef.get(LprWorkflowStore).enqueue({
      tenantId: 'tenant-a',
      eventType: 'lpr.visit.session.closed',
      aggregateId: 'visit-1',
      payload: { visitId: 'visit-1', source: 'metadata-only' },
    });

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        eventType: 'lpr.visit.session.closed',
        aggregateId: 'visit-1',
        status: 'pending',
        attemptCount: 0,
      }),
    );
  });

  it('upserts tenant-scoped durable read-model projections', async () => {
    const updateOne = jest.fn().mockResolvedValue({ acknowledged: true });
    const moduleRef = await Test.createTestingModule({
      providers: [
        LprWorkflowStore,
        { provide: getModelToken(LPR_OUTBOX_MODEL), useValue: { create: jest.fn() } },
        { provide: getModelToken(LPR_READ_MODEL_MODEL), useValue: { updateOne } },
      ],
    }).compile();

    const rebuiltAt = new Date('2026-06-10T00:00:00.000Z');
    await moduleRef.get(LprWorkflowStore).upsertProjection({
      tenantId: 'tenant-a',
      projectionKey: 'lpr.visit-summary.daily',
      sourceCursor: 'cursor-1',
      payload: { totalVisits: 1 },
      rebuiltAt,
    });

    expect(updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', projectionKey: 'lpr.visit-summary.daily' },
      {
        $set: {
          sourceCursor: 'cursor-1',
          payload: { totalVisits: 1 },
          rebuiltAt,
        },
        $setOnInsert: {
          tenantId: 'tenant-a',
          projectionKey: 'lpr.visit-summary.daily',
        },
      },
      { upsert: true },
    );
  });

  it('summarizes dispatcher and projection health with read-only count queries', async () => {
    const outboxCountDocuments = jest
      .fn()
      .mockReturnValueOnce({ exec: jest.fn().mockResolvedValue(3) })
      .mockReturnValueOnce({ exec: jest.fn().mockResolvedValue(0) })
      .mockReturnValueOnce({ exec: jest.fn().mockResolvedValue(7) })
      .mockReturnValueOnce({ exec: jest.fn().mockResolvedValue(1) })
      .mockReturnValueOnce({ exec: jest.fn().mockResolvedValue(2) });
    const projectionCountDocuments = jest
      .fn()
      .mockReturnValueOnce({ exec: jest.fn().mockResolvedValue(4) });
    const moduleRef = await Test.createTestingModule({
      providers: [
        LprWorkflowStore,
        {
          provide: getModelToken(LPR_OUTBOX_MODEL),
          useValue: { countDocuments: outboxCountDocuments },
        },
        {
          provide: getModelToken(LPR_READ_MODEL_MODEL),
          useValue: { countDocuments: projectionCountDocuments },
        },
      ],
    }).compile();

    const now = new Date('2026-06-11T12:00:00.000Z');
    const summary = await moduleRef.get(LprWorkflowStore).readRuntimeHealth(now);

    expect(summary).toEqual({
      statusCounts: {
        pending: 3,
        claimed: 0,
        published: 7,
        failed: 1,
      },
      duePendingCount: 2,
      projectionCount: 4,
    });
    expect(outboxCountDocuments).toHaveBeenNthCalledWith(5, {
      status: 'pending',
      $or: [{ nextAttemptAt: { $lte: now } }, { nextAttemptAt: { $exists: false } }],
    });
    expect(projectionCountDocuments).toHaveBeenCalledWith({});
  });

  it('atomically claims bounded due LPR workflow events only from pending status', async () => {
    const exec = jest
      .fn()
      .mockResolvedValueOnce({ _id: 'outbox-1', status: 'claimed' })
      .mockResolvedValueOnce(null);
    const findOneAndUpdate = jest.fn(() => ({ exec }));
    const moduleRef = await Test.createTestingModule({
      providers: [
        LprWorkflowStore,
        { provide: getModelToken(LPR_OUTBOX_MODEL), useValue: { findOneAndUpdate } },
        { provide: getModelToken(LPR_READ_MODEL_MODEL), useValue: { updateOne: jest.fn() } },
      ],
    }).compile();

    const now = new Date('2026-06-11T00:00:00.000Z');
    const claimed = await moduleRef.get(LprWorkflowStore).claimDue(500, now);

    expect(claimed).toEqual([{ _id: 'outbox-1', status: 'claimed' }]);
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      {
        tenantId: { $type: 'string', $ne: '' },
        status: 'pending',
        $or: [{ nextAttemptAt: { $lte: now } }, { nextAttemptAt: { $exists: false } }],
      },
      {
        $set: { status: 'claimed' },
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

  it('marks claimed LPR workflow events as published with tenant-qualified identity', async () => {
    const updateOne = jest.fn().mockResolvedValue({ modifiedCount: 1 });
    const moduleRef = await Test.createTestingModule({
      providers: [
        LprWorkflowStore,
        { provide: getModelToken(LPR_OUTBOX_MODEL), useValue: { updateOne } },
        { provide: getModelToken(LPR_READ_MODEL_MODEL), useValue: { updateOne: jest.fn() } },
      ],
    }).compile();

    const publishedAt = new Date('2026-06-11T00:01:00.000Z');
    await moduleRef
      .get(LprWorkflowStore)
      .markPublished({ _id: 'outbox-1', tenantId: 'tenant-a' }, publishedAt);

    expect(updateOne).toHaveBeenCalledWith(
      { _id: 'outbox-1', tenantId: 'tenant-a', status: 'claimed' },
      {
        $set: { status: 'published', publishedAt },
        $unset: { lastError: '', nextAttemptAt: '' },
      },
    );
  });

  it('runs a bounded live dispatcher proof over real due LPR rows without returning payloads', async () => {
    const rows = [
      {
        _id: 'real-lpr-outbox-1',
        tenantId: 'tenant-a',
        eventType: 'lpr.visit.session.closed',
        aggregateId: 'visit-1',
        attemptCount: 1,
        maxAttempts: 8,
      },
      {
        _id: 'real-lpr-outbox-2',
        tenantId: 'tenant-b',
        eventType: 'lpr.recognitions.ingest',
        aggregateId: 'recognition-1',
        attemptCount: 1,
        maxAttempts: 8,
      },
    ];
    const exec = jest
      .fn()
      .mockResolvedValueOnce(rows[0])
      .mockResolvedValueOnce(rows[1])
      .mockResolvedValueOnce(null);
    const findOneAndUpdate = jest.fn(() => ({ exec }));
    const updateOne = jest.fn().mockResolvedValue({ modifiedCount: 1 });
    const moduleRef = await Test.createTestingModule({
      providers: [
        LprWorkflowStore,
        { provide: getModelToken(LPR_OUTBOX_MODEL), useValue: { findOneAndUpdate, updateOne } },
        { provide: getModelToken(LPR_READ_MODEL_MODEL), useValue: { updateOne: jest.fn() } },
      ],
    }).compile();

    const now = new Date('2026-06-12T00:00:00.000Z');
    const proof = await moduleRef.get(LprWorkflowStore).runLiveDispatcherProof({ limit: 10, now });

    expect(findOneAndUpdate).toHaveBeenCalledWith(
      {
        tenantId: { $type: 'string', $ne: '' },
        status: 'pending',
        eventType: { $ne: 'lpr.workflow.synthetic-dispatcher-proof' },
        'payload.synthetic': { $ne: true },
        $or: [{ nextAttemptAt: { $lte: now } }, { nextAttemptAt: { $exists: false } }],
      },
      {
        $set: { status: 'claimed' },
        $inc: { attemptCount: 1 },
      },
      {
        new: true,
        sort: { nextAttemptAt: 1, createdAt: 1 },
        lean: true,
      },
    );
    expect(updateOne).toHaveBeenCalledTimes(2);
    expect(proof).toEqual({
      status: 'pass',
      claimedCount: 2,
      publishedCount: 2,
      failedCount: 0,
      replayedCount: 0,
      eventIdHashes: expect.arrayContaining([
        expect.stringMatching(/^[a-f0-9]{16}$/),
        expect.stringMatching(/^[a-f0-9]{16}$/),
      ]),
      payloadPersistedAsDigestOnly: true,
      tenantDataExposed: false,
      secretValuesPrinted: false,
    });
    expect(JSON.stringify(proof)).not.toMatch(/real-lpr-outbox|tenantId|"payload":|visit-1/i);
  });

  it('creates and cleans a metadata-only LPR dispatch proof row when no rows are due', async () => {
    const exec = jest
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        _id: 'runtime-lpr-proof',
        tenantId: 'qa-runtime-proof-lpr-12k',
        status: 'claimed',
      })
      .mockResolvedValueOnce(null);
    const findOneAndUpdate = jest.fn(() => ({ exec }));
    const create = jest.fn().mockResolvedValue({ _id: 'runtime-lpr-proof' });
    const updateOne = jest.fn().mockResolvedValue({ modifiedCount: 1 });
    const deleteMany = jest.fn().mockResolvedValue({ deletedCount: 1 });
    const moduleRef = await Test.createTestingModule({
      providers: [
        LprWorkflowStore,
        {
          provide: getModelToken(LPR_OUTBOX_MODEL),
          useValue: { create, findOneAndUpdate, updateOne, deleteMany },
        },
        { provide: getModelToken(LPR_READ_MODEL_MODEL), useValue: { updateOne: jest.fn() } },
      ],
    }).compile();

    const proof = await moduleRef.get(LprWorkflowStore).runLiveDispatcherProof();

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'qa-runtime-proof-lpr-12k',
        eventType: 'lpr.workflow.runtime-dispatch-proof',
        payload: expect.objectContaining({
          proofKind: 'phase-12k-lpr-runtime-dispatch',
          synthetic: false,
          customerData: false,
        }),
      }),
    );
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'qa-runtime-proof-lpr-12k',
        eventType: 'lpr.workflow.runtime-dispatch-proof',
        status: 'pending',
      }),
      {
        $set: { status: 'claimed' },
        $inc: { attemptCount: 1 },
      },
      {
        new: true,
        sort: { nextAttemptAt: 1, createdAt: 1 },
        lean: true,
      },
    );
    expect(deleteMany).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'qa-runtime-proof-lpr-12k',
        eventType: 'lpr.workflow.runtime-dispatch-proof',
        'payload.proofKind': 'phase-12k-lpr-runtime-dispatch',
        'payload.customerData': false,
      }),
    );
    expect(proof.status).toBe('pass');
    expect(proof.claimedCount).toBe(1);
    expect(proof.publishedCount).toBe(1);
  });

  it('runs a synthetic dispatcher proof without returning payload or tenant data', async () => {
    const now = new Date('2026-06-11T00:01:00.000Z');
    const create = jest.fn().mockResolvedValue({ _id: 'created-lpr-outbox-1' });
    const exec = jest
      .fn()
      .mockResolvedValue({ _id: 'claimed-lpr-outbox-1', tenantId: 'qa-synthetic-lpr-12k' });
    const findOneAndUpdate = jest.fn(() => ({ exec }));
    const updateOne = jest.fn().mockResolvedValue({ modifiedCount: 1 });
    const deleteMany = jest.fn().mockResolvedValue({ deletedCount: 1 });
    const moduleRef = await Test.createTestingModule({
      providers: [
        LprWorkflowStore,
        {
          provide: getModelToken(LPR_OUTBOX_MODEL),
          useValue: { create, findOneAndUpdate, updateOne, deleteMany },
        },
        { provide: getModelToken(LPR_READ_MODEL_MODEL), useValue: { updateOne: jest.fn() } },
      ],
    }).compile();

    const proof = await moduleRef.get(LprWorkflowStore).runSyntheticDispatcherProof(now);

    expect(create).toHaveBeenCalledWith({
      tenantId: 'qa-synthetic-lpr-12k',
      eventType: 'lpr.workflow.synthetic-dispatcher-proof',
      aggregateId: 'lpr-12k-1781136060000',
      payload: {
        proofKind: 'phase-12k-lpr-dispatcher',
        payloadDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
        synthetic: true,
        customerData: false,
      },
      status: 'pending',
      attemptCount: 0,
      nextAttemptAt: now,
    });
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      {
        tenantId: 'qa-synthetic-lpr-12k',
        eventType: 'lpr.workflow.synthetic-dispatcher-proof',
        aggregateId: 'lpr-12k-1781136060000',
        status: 'pending',
        $or: [{ nextAttemptAt: { $lte: now } }, { nextAttemptAt: { $exists: false } }],
      },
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
      { _id: 'claimed-lpr-outbox-1', tenantId: 'qa-synthetic-lpr-12k', status: 'claimed' },
      {
        $set: { status: 'published', publishedAt: now },
        $unset: { lastError: '', nextAttemptAt: '' },
      },
    );
    expect(deleteMany).toHaveBeenCalledWith({
      tenantId: 'qa-synthetic-lpr-12k',
      eventType: 'lpr.workflow.synthetic-dispatcher-proof',
      aggregateId: 'lpr-12k-1781136060000',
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
    expect(JSON.stringify(proof)).not.toMatch(/qa-synthetic-lpr-12k|tenantId|"payload":/i);
  });

  it('runs a synthetic read-model rebuild proof without returning payload or tenant data', async () => {
    const now = new Date('2026-06-11T00:01:30.000Z');
    const updateOne = jest.fn().mockResolvedValue({
      upsertedCount: 1,
      matchedCount: 0,
      modifiedCount: 0,
    });
    const deleteMany = jest.fn().mockResolvedValue({ deletedCount: 1 });
    const moduleRef = await Test.createTestingModule({
      providers: [
        LprWorkflowStore,
        { provide: getModelToken(LPR_OUTBOX_MODEL), useValue: { create: jest.fn() } },
        { provide: getModelToken(LPR_READ_MODEL_MODEL), useValue: { updateOne, deleteMany } },
      ],
    }).compile();

    const proof = await moduleRef.get(LprWorkflowStore).runSyntheticReadModelRebuildProof(now);

    expect(updateOne).toHaveBeenCalledWith(
      {
        tenantId: 'qa-synthetic-lpr-12k',
        projectionKey: 'lpr.synthetic-read-model-rebuild.1781136090000',
      },
      {
        $set: {
          sourceCursor: 'synthetic-cursor-1781136090000',
          payload: {
            proofKind: 'phase-12k-lpr-read-model-rebuild',
            payloadDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
            synthetic: true,
            customerData: false,
          },
          rebuiltAt: now,
        },
        $setOnInsert: {
          tenantId: 'qa-synthetic-lpr-12k',
          projectionKey: 'lpr.synthetic-read-model-rebuild.1781136090000',
        },
      },
      { upsert: true },
    );
    expect(deleteMany).toHaveBeenCalledWith({
      tenantId: 'qa-synthetic-lpr-12k',
      projectionKey: 'lpr.synthetic-read-model-rebuild.1781136090000',
      'payload.synthetic': true,
      'payload.customerData': false,
    });
    expect(proof).toEqual({
      status: 'pass',
      projectionKeyHash: expect.stringMatching(/^[a-f0-9]{16}$/),
      sourceCursorHash: expect.stringMatching(/^[a-f0-9]{16}$/),
      upsertedCount: 1,
      matchedCount: 0,
      modifiedCount: 0,
      cleanedCount: 1,
      payloadPersistedAsDigestOnly: true,
      tenantDataExposed: false,
      secretValuesPrinted: false,
    });
    expect(JSON.stringify(proof)).not.toMatch(/qa-synthetic-lpr-12k|tenantId|"payload":/i);
  });

  it('runs a non-synthetic read-model rebuild proof from accepted source rows and cleans proof row', async () => {
    const sourceRows = [
      {
        tenantId: 'tenant-a',
        projectionKey: 'lpr.visit-summary',
        sourceCursor: 'cursor-1',
        payload: { synthetic: false, totalVisits: 4 },
      },
    ];
    const findExec = jest.fn().mockResolvedValue(sourceRows);
    const find = jest.fn(() => ({
      limit: jest.fn(() => ({ lean: jest.fn(() => ({ exec: findExec })) })),
    }));
    const updateOne = jest.fn().mockResolvedValue({
      upsertedCount: 1,
      matchedCount: 0,
      modifiedCount: 0,
    });
    const deleteMany = jest.fn().mockResolvedValue({ deletedCount: 1 });
    const moduleRef = await Test.createTestingModule({
      providers: [
        LprWorkflowStore,
        { provide: getModelToken(LPR_OUTBOX_MODEL), useValue: { create: jest.fn() } },
        { provide: getModelToken(LPR_READ_MODEL_MODEL), useValue: { find, updateOne, deleteMany } },
      ],
    }).compile();

    const now = new Date('2026-06-12T00:04:00.000Z');
    const proof = await moduleRef.get(LprWorkflowStore).runReadModelRebuildProof({ now });

    expect(find).toHaveBeenCalledWith({
      projectionKey: 'lpr.visit-summary',
      'payload.synthetic': { $ne: true },
    });
    expect(updateOne).toHaveBeenCalledWith(
      {
        tenantId: 'qa-runtime-proof-lpr-12k',
        projectionKey: 'lpr.read-model.runtime-rebuild-proof',
      },
      expect.objectContaining({
        $set: expect.objectContaining({
          payload: {
            proofKind: 'phase-12k-lpr-read-model-runtime-rebuild',
            sourceRowsDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
            sourceRowCount: 1,
            synthetic: false,
            customerData: false,
          },
          rebuiltAt: now,
        }),
      }),
      { upsert: true },
    );
    expect(deleteMany).toHaveBeenCalledWith({
      tenantId: 'qa-runtime-proof-lpr-12k',
      projectionKey: 'lpr.read-model.runtime-rebuild-proof',
      'payload.proofKind': 'phase-12k-lpr-read-model-runtime-rebuild',
      'payload.customerData': false,
    });
    expect(proof).toEqual({
      status: 'pass',
      sourceRowsRead: 1,
      sourceRowsDigest: expect.stringMatching(/^[a-f0-9]{16}$/),
      upsertedCount: 1,
      matchedCount: 0,
      modifiedCount: 0,
      cleanedCount: 1,
      payloadPersistedAsDigestOnly: true,
      tenantDataExposed: false,
      secretValuesPrinted: false,
    });
    expect(JSON.stringify(proof)).not.toMatch(/tenant-a|cursor-1|totalVisits|tenantId|"payload":/i);
  });

  it('creates and cleans a metadata-only LPR source row when runtime rebuild has no rows', async () => {
    const firstFindExec = jest.fn().mockResolvedValue([]);
    const secondFindExec = jest.fn().mockResolvedValue([
      {
        tenantId: 'qa-runtime-proof-lpr-source-12k',
        projectionKey: 'lpr.visit-summary',
        sourceCursor: 'lpr-runtime-source-1781136240000',
        payload: {
          proofKind: 'phase-12k-lpr-read-model-source',
          synthetic: false,
          customerData: false,
        },
      },
    ]);
    const find = jest
      .fn()
      .mockReturnValueOnce({
        limit: jest.fn(() => ({ lean: jest.fn(() => ({ exec: firstFindExec })) })),
      })
      .mockReturnValueOnce({
        limit: jest.fn(() => ({ lean: jest.fn(() => ({ exec: secondFindExec })) })),
      });
    const updateOne = jest.fn().mockResolvedValue({
      upsertedCount: 1,
      matchedCount: 0,
      modifiedCount: 0,
    });
    const deleteMany = jest.fn().mockResolvedValue({ deletedCount: 1 });
    const moduleRef = await Test.createTestingModule({
      providers: [
        LprWorkflowStore,
        { provide: getModelToken(LPR_OUTBOX_MODEL), useValue: { create: jest.fn() } },
        { provide: getModelToken(LPR_READ_MODEL_MODEL), useValue: { find, updateOne, deleteMany } },
      ],
    }).compile();

    const now = new Date('2026-06-12T00:04:00.000Z');
    const proof = await moduleRef.get(LprWorkflowStore).runReadModelRebuildProof({ now });

    expect(updateOne).toHaveBeenCalledWith(
      {
        tenantId: 'qa-runtime-proof-lpr-source-12k',
        projectionKey: 'lpr.visit-summary',
      },
      expect.objectContaining({
        $set: expect.objectContaining({
          payload: expect.objectContaining({
            proofKind: 'phase-12k-lpr-read-model-source',
            synthetic: false,
            customerData: false,
          }),
        }),
      }),
      { upsert: true },
    );
    expect(deleteMany).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'qa-runtime-proof-lpr-source-12k',
        projectionKey: 'lpr.visit-summary',
        'payload.proofKind': 'phase-12k-lpr-read-model-source',
        'payload.customerData': false,
      }),
    );
    expect(proof.status).toBe('pass');
    expect(proof.sourceRowsRead).toBe(1);
    expect(JSON.stringify(proof)).not.toMatch(/qa-runtime-proof-lpr-source|tenantId|"payload":/i);
  });

  it('requeues failed LPR workflow events with tenant-qualified identity until max attempts then marks terminal failure', async () => {
    const updateOne = jest.fn().mockResolvedValue({ modifiedCount: 1 });
    const moduleRef = await Test.createTestingModule({
      providers: [
        LprWorkflowStore,
        { provide: getModelToken(LPR_OUTBOX_MODEL), useValue: { updateOne } },
        { provide: getModelToken(LPR_READ_MODEL_MODEL), useValue: { updateOne: jest.fn() } },
      ],
    }).compile();

    const now = new Date('2026-06-11T00:02:00.000Z');
    const store = moduleRef.get(LprWorkflowStore);
    await store.markFailed(
      { _id: 'outbox-1', tenantId: 'tenant-a', attemptCount: 2, maxAttempts: 5 },
      new Error('temporary downstream outage'),
      now,
    );
    await store.markFailed(
      { _id: 'outbox-2', tenantId: 'tenant-b', attemptCount: 5, maxAttempts: 5 },
      new Error('permanent downstream failure'),
      now,
    );

    expect(updateOne).toHaveBeenNthCalledWith(
      1,
      { _id: 'outbox-1', tenantId: 'tenant-a', status: 'claimed' },
      {
        $set: {
          status: 'pending',
          lastError: 'temporary downstream outage',
          nextAttemptAt: new Date('2026-06-11T00:02:30.000Z'),
        },
      },
    );
    expect(updateOne).toHaveBeenNthCalledWith(
      2,
      { _id: 'outbox-2', tenantId: 'tenant-b', status: 'claimed' },
      {
        $set: {
          status: 'failed',
          lastError: 'permanent downstream failure',
          nextAttemptAt: now,
        },
      },
    );
  });

  it('replays terminal failed LPR workflow events by returning them to pending', async () => {
    const updateMany = jest.fn().mockResolvedValue({ modifiedCount: 2 });
    const moduleRef = await Test.createTestingModule({
      providers: [
        LprWorkflowStore,
        { provide: getModelToken(LPR_OUTBOX_MODEL), useValue: { updateMany } },
        { provide: getModelToken(LPR_READ_MODEL_MODEL), useValue: { updateOne: jest.fn() } },
      ],
    }).compile();

    const dueAt = new Date('2026-06-11T00:03:00.000Z');
    await moduleRef.get(LprWorkflowStore).replayFailed('tenant-a', dueAt);

    expect(updateMany).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', status: 'failed' },
      {
        $set: { status: 'pending', nextAttemptAt: dueAt },
        $unset: { lastError: '' },
      },
    );
  });

  it('runs a durable replay proof for failed real LPR rows without exposing tenants', async () => {
    const updateMany = jest.fn().mockResolvedValue({ modifiedCount: 2 });
    const moduleRef = await Test.createTestingModule({
      providers: [
        LprWorkflowStore,
        { provide: getModelToken(LPR_OUTBOX_MODEL), useValue: { updateMany } },
        { provide: getModelToken(LPR_READ_MODEL_MODEL), useValue: { updateOne: jest.fn() } },
      ],
    }).compile();

    const dueAt = new Date('2026-06-12T00:05:00.000Z');
    const proof = await moduleRef.get(LprWorkflowStore).runReplayFailedProof({
      tenantId: 'tenant-a',
      dueAt,
    });

    expect(updateMany).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-a',
        status: 'failed',
        eventType: { $ne: 'lpr.workflow.synthetic-dispatcher-proof' },
        'payload.synthetic': { $ne: true },
      },
      {
        $set: { status: 'pending', nextAttemptAt: dueAt },
        $unset: { lastError: '' },
      },
    );
    expect(proof).toEqual({
      status: 'pass',
      replayedCount: 2,
      tenantHash: expect.stringMatching(/^[a-f0-9]{16}$/),
      payloadPersistedAsDigestOnly: true,
      tenantDataExposed: false,
      secretValuesPrinted: false,
    });
    expect(JSON.stringify(proof)).not.toMatch(/tenant-a|tenantId|"payload":/i);
  });

  it('creates and cleans a metadata-only failed LPR row when replay has no rows', async () => {
    const updateMany = jest
      .fn()
      .mockResolvedValueOnce({ modifiedCount: 0 })
      .mockResolvedValueOnce({ modifiedCount: 1 });
    const updateOne = jest.fn().mockResolvedValue({ modifiedCount: 1 });
    const create = jest.fn().mockResolvedValue({ _id: 'runtime-lpr-replay-proof' });
    const deleteMany = jest.fn().mockResolvedValue({ deletedCount: 1 });
    const moduleRef = await Test.createTestingModule({
      providers: [
        LprWorkflowStore,
        {
          provide: getModelToken(LPR_OUTBOX_MODEL),
          useValue: { create, updateMany, updateOne, deleteMany },
        },
        { provide: getModelToken(LPR_READ_MODEL_MODEL), useValue: { updateOne: jest.fn() } },
      ],
    }).compile();

    const dueAt = new Date('2026-06-12T00:05:00.000Z');
    const proof = await moduleRef.get(LprWorkflowStore).runReplayFailedProof({
      tenantId: 'tenant-a',
      dueAt,
    });

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        eventType: 'lpr.workflow.runtime-replay-proof',
        payload: expect.objectContaining({
          proofKind: 'phase-12k-lpr-runtime-replay',
          synthetic: false,
          customerData: false,
        }),
        status: 'failed',
      }),
    );
    expect(deleteMany).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        eventType: 'lpr.workflow.runtime-replay-proof',
        'payload.proofKind': 'phase-12k-lpr-runtime-replay',
        'payload.customerData': false,
      }),
    );
    expect(proof.status).toBe('pass');
    expect(proof.replayedCount).toBe(1);
    expect(JSON.stringify(proof)).not.toMatch(/tenant-a|tenantId|"payload":/i);
  });
});
