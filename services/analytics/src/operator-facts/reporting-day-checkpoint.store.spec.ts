import type { Connection } from 'mongoose';
import { EXACT_CROSSING_FORMAT } from '../operator-first/exact-crossing-ledger';
import {
  MongoReportingDayCheckpointStore,
  REPORTING_DAY_CHECKPOINT_FORMAT,
  type ReportingDayCheckpoint,
  type ReportingDayCheckpointScope,
} from './reporting-day-checkpoint.store';

const limits = { maxIdentityBytes: 128, maxAssignments: 10, queryTimeoutMs: 2_000 };

function scope(overrides: Partial<ReportingDayCheckpointScope> = {}): ReportingDayCheckpointScope {
  return {
    tenantId: 'tenant-a',
    siteId: 'site-a',
    boundarySetId: 'main-door',
    assignments: [{ cameraId: 'camera-main', boundaryId: 'main-door-line' }],
    timePolicyVersion: 4,
    ianaTimezone: 'Asia/Kolkata',
    businessDayStartsAt: '07:00',
    approvalConfirmedBy: 'operator-a',
    approvalConfirmedAt: '2026-09-05T01:30:00.000Z',
    baselineValue: 0,
    baselineAt: '2026-09-05T01:30:00.000Z',
    ...overrides,
  };
}

function checkpoint(overrides: Partial<ReportingDayCheckpoint> = {}): ReportingDayCheckpoint {
  return {
    ...scope(),
    businessDate: '2026-09-05',
    previousCheckpointAt: '2026-09-05T01:30:00.000Z',
    checkpointAt: '2026-09-06T01:30:00.000Z',
    startingBalance: 0,
    openingBalance: 230,
    acceptedEvents: 2000,
    entryCrossings: 1245,
    exitCrossings: 1015,
    evidenceObservedAt: '2026-09-06T01:30:00.000Z',
    exactMethodVersion: 'provider.exact.v2',
    ...overrides,
  };
}

function database() {
  const rows: Record<string, unknown>[] = [];
  let lateEvent: Record<string, unknown> | null = null;
  const findOne = jest.fn(async (filter: Record<string, unknown>) => {
    if (filter.format === EXACT_CROSSING_FORMAT) return lateEvent;
    if (typeof filter._id === 'string')
      return rows.find((row) => row._id === filter._id && row.tenantId === filter.tenantId) ?? null;
    const expectedCheckpoint = filter.checkpointAt;
    if (expectedCheckpoint instanceof Date)
      return (
        rows.find(
          (row) =>
            row.tenantId === filter.tenantId &&
            row.chainId === filter.chainId &&
            row.checkpointAt instanceof Date &&
            row.checkpointAt.getTime() === expectedCheckpoint.getTime(),
        ) ?? null
      );
    const bounds = expectedCheckpoint as { $gte?: Date; $lte?: Date } | undefined;
    return (
      rows
        .filter(
          (row) =>
            row.recordKind === 'reporting_day_checkpoint' &&
            row.format === REPORTING_DAY_CHECKPOINT_FORMAT &&
            row.tenantId === filter.tenantId &&
            row.chainId === filter.chainId &&
            row.checkpointAt instanceof Date &&
            (!bounds?.$gte || row.checkpointAt >= bounds.$gte) &&
            (!bounds?.$lte || row.checkpointAt <= bounds.$lte),
        )
        .sort(
          (left, right) =>
            (right.checkpointAt as Date).getTime() - (left.checkpointAt as Date).getTime(),
        )[0] ?? null
    );
  });
  const insertOne = jest.fn(async (document: Record<string, unknown>) => {
    if (rows.some((row) => row._id === document._id)) throw { code: 11000 };
    rows.push(document);
    return { acknowledged: true };
  });
  const createIndex = jest.fn(async () => 'reporting_day_checkpoint_chain_v1');
  const collection = { findOne, insertOne, createIndex };
  const connection = {
    db: {
      databaseName: 'veyviz_analytics',
      collection: jest.fn(() => collection),
    },
  } as unknown as Connection;
  return {
    rows,
    findOne,
    insertOne,
    createIndex,
    connection,
    setLateEvent(value: Record<string, unknown> | null) {
      lateEvent = value;
    },
  };
}

describe('MongoReportingDayCheckpointStore', () => {
  it('persists 1245/1015 as a 230 opening and restores it after restart', async () => {
    const db = database();
    const first = MongoReportingDayCheckpointStore.fromConnection(
      db.connection,
      'veyviz_analytics',
      limits,
    );
    await expect(first.seal(checkpoint())).resolves.toEqual(checkpoint());
    expect(db.insertOne).toHaveBeenCalledWith(
      expect.objectContaining({
        recordKind: 'reporting_day_checkpoint',
        businessDate: '2026-09-05',
        ianaTimezone: 'Asia/Kolkata',
        businessDayStartsAt: '07:00',
      }),
      { writeConcern: { w: 'majority', j: true } },
    );

    const afterRestart = MongoReportingDayCheckpointStore.fromConnection(
      db.connection,
      'veyviz_analytics',
      limits,
    );
    await expect(afterRestart.readLatest(scope(), '2026-09-06T01:30:00.000Z')).resolves.toEqual(
      checkpoint(),
    );
  });

  it('chains the next saved day from 230 to 232 without the first day raw rows', async () => {
    const db = database();
    const store = MongoReportingDayCheckpointStore.fromConnection(
      db.connection,
      'veyviz_analytics',
      limits,
    );
    await store.seal(checkpoint());
    const next = checkpoint({
      businessDate: '2026-09-06',
      previousCheckpointAt: '2026-09-06T01:30:00.000Z',
      checkpointAt: '2026-09-07T01:30:00.000Z',
      startingBalance: 230,
      openingBalance: 232,
      acceptedEvents: 1,
      entryCrossings: 3,
      exitCrossings: 1,
      evidenceObservedAt: '2026-09-07T01:30:00.000Z',
    });
    await expect(store.seal(next)).resolves.toEqual(next);
    await expect(store.readLatest(scope(), '2026-09-07T01:30:00.000Z')).resolves.toEqual(next);
  });

  it('isolates checkpoint chains by tenant and saved timezone policy', async () => {
    const db = database();
    const store = MongoReportingDayCheckpointStore.fromConnection(
      db.connection,
      'veyviz_analytics',
      limits,
    );
    await store.seal(checkpoint());
    await expect(
      store.readLatest(scope({ tenantId: 'tenant-b' }), '2026-09-06T01:30:00.000Z'),
    ).resolves.toBeNull();
    await expect(
      store.readLatest(
        scope({ ianaTimezone: 'UTC', baselineAt: '2026-09-05T07:00:00.000Z' }),
        '2026-09-06T07:00:00.000Z',
      ),
    ).resolves.toBeNull();
  });

  it('replays identical content and refuses changed content for the same day', async () => {
    const db = database();
    const store = MongoReportingDayCheckpointStore.fromConnection(
      db.connection,
      'veyviz_analytics',
      limits,
    );
    await store.seal(checkpoint());
    await expect(store.seal(checkpoint())).resolves.toEqual(checkpoint());
    await expect(
      store.seal(checkpoint({ entryCrossings: 1246, openingBalance: 231 })),
    ).rejects.toMatchObject({ code: 'content_conflict' });
  });

  it('refuses a missing predecessor instead of inventing an incomplete baseline', async () => {
    const db = database();
    const store = MongoReportingDayCheckpointStore.fromConnection(
      db.connection,
      'veyviz_analytics',
      limits,
    );
    await expect(
      store.seal(
        checkpoint({
          businessDate: '2026-09-06',
          previousCheckpointAt: '2026-09-06T01:30:00.000Z',
          checkpointAt: '2026-09-07T01:30:00.000Z',
          startingBalance: 230,
          openingBalance: 232,
          acceptedEvents: 1,
          entryCrossings: 3,
          exitCrossings: 1,
          evidenceObservedAt: '2026-09-07T01:30:00.000Z',
        }),
      ),
    ).rejects.toMatchObject({ code: 'content_conflict' });
  });

  it('surfaces a crossing accepted after its reporting day closed as an explicit conflict', async () => {
    const db = database();
    const store = MongoReportingDayCheckpointStore.fromConnection(
      db.connection,
      'veyviz_analytics',
      limits,
    );
    await store.seal(checkpoint());
    db.setLateEvent({
      format: EXACT_CROSSING_FORMAT,
      tenantId: 'tenant-a',
      cameraId: 'camera-main',
      boundaryId: 'main-door-line',
      observedAt: new Date('2026-09-05T12:00:00.000Z'),
      acceptedAt: new Date('2026-09-06T01:30:01.000Z'),
    });
    await expect(store.readLatest(scope(), '2026-09-06T01:30:00.000Z')).rejects.toMatchObject({
      code: 'late_event',
    });
    expect(db.findOne).toHaveBeenLastCalledWith(
      expect.objectContaining({
        format: EXACT_CROSSING_FORMAT,
        tenantId: 'tenant-a',
        $and: [
          { $or: [{ cameraId: 'camera-main', boundaryId: 'main-door-line' }] },
          {
            $or: [
              {
                observedAt: {
                  $gte: new Date('2026-09-05T01:30:00.000Z'),
                  $lt: new Date('2026-09-06T01:30:00.000Z'),
                },
                acceptedAt: { $gte: new Date('2026-09-06T01:30:00.000Z') },
              },
            ],
          },
        ],
      }),
      expect.objectContaining({ readConcern: { level: 'majority' }, readPreference: 'primary' }),
    );
  });

  it('provisions only the explicit durable checkpoint query index', async () => {
    const db = database();
    const store = MongoReportingDayCheckpointStore.fromConnection(
      db.connection,
      'veyviz_analytics',
      limits,
    );
    await store.ensureQueryIndex();
    expect(db.createIndex).toHaveBeenCalledWith(
      { recordKind: 1, tenantId: 1, chainId: 1, checkpointAt: -1 },
      { name: 'reporting_day_checkpoint_chain_v1', collation: { locale: 'simple' } },
    );
  });
});
