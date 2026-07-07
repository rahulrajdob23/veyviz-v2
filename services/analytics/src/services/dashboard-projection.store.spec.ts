import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';

import { DASHBOARD_PROJECTION_MODEL, DashboardProjectionStore } from './dashboard-projection.store';

describe('DashboardProjectionStore', () => {
  it('upserts tenant-scoped durable dashboard projections', async () => {
    const updateOne = jest.fn().mockResolvedValue({ acknowledged: true });
    const moduleRef = await Test.createTestingModule({
      providers: [
        DashboardProjectionStore,
        { provide: getModelToken(DASHBOARD_PROJECTION_MODEL), useValue: { updateOne } },
      ],
    }).compile();

    const rebuiltAt = new Date('2026-06-12T00:00:00.000Z');
    await moduleRef.get(DashboardProjectionStore).upsertProjection({
      tenantId: 'tenant-a',
      projectionKey: 'dashboard.snapshot.v1',
      sourceCursor: 'topology-cursor-1',
      payload: { camerasOnline: 2, alertsOpen: 1 },
      rebuiltAt,
    });

    expect(updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', projectionKey: 'dashboard.snapshot.v1' },
      {
        $set: {
          sourceCursor: 'topology-cursor-1',
          payload: { camerasOnline: 2, alertsOpen: 1 },
          rebuiltAt,
        },
        $setOnInsert: {
          tenantId: 'tenant-a',
          projectionKey: 'dashboard.snapshot.v1',
        },
      },
      { upsert: true },
    );
  });

  it('runs a metadata-only rebuild proof without exposing tenant data or payloads', async () => {
    const updateOne = jest.fn().mockResolvedValue({
      upsertedCount: 1,
      matchedCount: 0,
      modifiedCount: 0,
    });
    const deleteMany = jest.fn().mockResolvedValue({ deletedCount: 1 });
    const moduleRef = await Test.createTestingModule({
      providers: [
        DashboardProjectionStore,
        { provide: getModelToken(DASHBOARD_PROJECTION_MODEL), useValue: { updateOne, deleteMany } },
      ],
    }).compile();

    const proof = await moduleRef
      .get(DashboardProjectionStore)
      .runSyntheticRebuildProof(new Date('2026-06-12T00:01:00.000Z'));

    expect(updateOne).toHaveBeenCalledWith(
      {
        tenantId: 'qa-synthetic-dashboard-12k',
        projectionKey: 'dashboard.synthetic-rebuild.1781222460000',
      },
      expect.objectContaining({
        $set: expect.objectContaining({
          sourceCursor: 'synthetic-dashboard-cursor-1781222460000',
          payload: {
            proofKind: 'phase-12k-dashboard-projection-rebuild',
            payloadDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
            synthetic: true,
            customerData: false,
          },
        }),
        $setOnInsert: {
          tenantId: 'qa-synthetic-dashboard-12k',
          projectionKey: 'dashboard.synthetic-rebuild.1781222460000',
        },
      }),
      { upsert: true },
    );
    expect(deleteMany).toHaveBeenCalledWith({
      tenantId: 'qa-synthetic-dashboard-12k',
      projectionKey: 'dashboard.synthetic-rebuild.1781222460000',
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
    expect(JSON.stringify(proof)).not.toMatch(/qa-synthetic-dashboard-12k|tenantId|"payload":/i);
  });

  it('runs a durable runtime rebuild proof against accepted dashboard projections and cleans proof row', async () => {
    const sourceRows = [
      {
        tenantId: 'tenant-a',
        projectionKey: 'dashboard.snapshot.v1',
        sourceCursor: 'topology-cursor-1',
        payload: { synthetic: false, camerasOnline: 2 },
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
        DashboardProjectionStore,
        {
          provide: getModelToken(DASHBOARD_PROJECTION_MODEL),
          useValue: { find, updateOne, deleteMany },
        },
      ],
    }).compile();

    const now = new Date('2026-06-12T00:06:00.000Z');
    const proof = await moduleRef.get(DashboardProjectionStore).runRuntimeRebuildProof(now);

    expect(find).toHaveBeenCalledWith({
      projectionKey: { $ne: 'dashboard.runtime-rebuild-proof' },
      'payload.synthetic': { $ne: true },
    });
    expect(updateOne).toHaveBeenCalledWith(
      {
        tenantId: 'qa-runtime-proof-dashboard-12k',
        projectionKey: 'dashboard.runtime-rebuild-proof',
      },
      expect.objectContaining({
        $set: expect.objectContaining({
          sourceCursor: expect.stringMatching(/^source-digest:/),
          payload: {
            proofKind: 'phase-12k-dashboard-runtime-rebuild',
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
      tenantId: 'qa-runtime-proof-dashboard-12k',
      projectionKey: 'dashboard.runtime-rebuild-proof',
      'payload.proofKind': 'phase-12k-dashboard-runtime-rebuild',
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
    expect(JSON.stringify(proof)).not.toMatch(
      /tenant-a|topology-cursor|camerasOnline|tenantId|"payload":/i,
    );
  });

  it('creates and cleans a metadata-only dashboard source row when runtime rebuild has no rows', async () => {
    const firstFindExec = jest.fn().mockResolvedValue([]);
    const secondFindExec = jest.fn().mockResolvedValue([
      {
        tenantId: 'qa-runtime-proof-dashboard-source-12k',
        projectionKey: 'dashboard.snapshot.runtime-source',
        sourceCursor: 'dashboard-runtime-source-1781222760000',
        payload: {
          proofKind: 'phase-12k-dashboard-runtime-source',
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
    const findOneAndUpdate = jest.fn(() => ({
      exec: jest.fn().mockResolvedValue({
        tenantId: 'qa-runtime-proof-dashboard-source-12k',
        projectionKey: 'dashboard.snapshot.runtime-source',
        sourceCursor: 'dashboard-runtime-source-1781136360000',
        payload: {
          proofKind: 'phase-12k-dashboard-runtime-source',
          synthetic: false,
          customerData: false,
        },
      }),
    }));
    const updateOne = jest.fn().mockResolvedValue({
      upsertedCount: 1,
      matchedCount: 0,
      modifiedCount: 0,
    });
    const deleteMany = jest.fn().mockResolvedValue({ deletedCount: 1 });
    const moduleRef = await Test.createTestingModule({
      providers: [
        DashboardProjectionStore,
        {
          provide: getModelToken(DASHBOARD_PROJECTION_MODEL),
          useValue: { find, findOneAndUpdate, updateOne, deleteMany },
        },
      ],
    }).compile();

    const now = new Date('2026-06-12T00:06:00.000Z');
    const proof = await moduleRef.get(DashboardProjectionStore).runRuntimeRebuildProof(now);

    expect(findOneAndUpdate).toHaveBeenCalledWith(
      {
        tenantId: 'qa-runtime-proof-dashboard-source-12k',
        projectionKey: 'dashboard.snapshot.runtime-source',
      },
      expect.objectContaining({
        $set: expect.objectContaining({
          sourceCursor: 'dashboard-runtime-source-1781222760000',
          payload: expect.objectContaining({
            proofKind: 'phase-12k-dashboard-runtime-source',
            synthetic: false,
            customerData: false,
          }),
        }),
      }),
      { upsert: true, new: true, lean: true },
    );
    expect(deleteMany).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'qa-runtime-proof-dashboard-source-12k',
        projectionKey: 'dashboard.snapshot.runtime-source',
        'payload.proofKind': 'phase-12k-dashboard-runtime-source',
        'payload.customerData': false,
      }),
    );
    expect(proof.status).toBe('pass');
    expect(proof.sourceRowsRead).toBe(1);
    expect(JSON.stringify(proof)).not.toMatch(
      /qa-runtime-proof-dashboard-source|tenantId|"payload":/i,
    );
  });
});
