import type { Connection } from 'mongoose';
import { MongoDirectAreaFactOwner, MongoOperatorFactDataOwner } from './operator-fact-mongo-owner';
import type { MeasurementAnalyticsReading } from '../services/measurement-v2.service';

const limits = {
  maxIdentityBytes: 128,
  maxAssignments: 10,
  maxRangeMs: 86_400_000,
  maxPageSize: 100,
  maxAggregateEvents: 10_000,
  queryTimeoutMs: 2_000,
};
const range = {
  tenantId: 'tenant-a',
  assignments: [{ cameraId: 'door-camera', boundaryId: 'main-door-line' }],
  fromInclusive: '2026-09-06T01:30:00.000Z',
  toExclusive: '2026-09-06T01:31:00.000Z',
};

function setup() {
  const perimeterFindOne = jest.fn().mockResolvedValue({
    latestCount: 87,
    lastUpdated: Date.parse('2026-09-06T01:30:55.000Z'),
    polygonCalibrationId: 'food-court-v4',
  });
  const exactFindOne = jest.fn().mockResolvedValue({
    observedAt: new Date('2026-09-06T01:30:58.000Z'),
    entryDelta: 3,
    exitDelta: 1,
  });
  const toArray = jest.fn().mockResolvedValue([
    {
      acceptedEvents: 2000,
      entryCrossings: { toString: () => '1245' },
      exitCrossings: { toString: () => '1015' },
    },
  ]);
  const aggregate = jest.fn().mockReturnValue({ toArray });
  const collection = jest.fn((name: string) =>
    name === 'perimeters' ? { findOne: perimeterFindOne } : { findOne: exactFindOne, aggregate },
  );
  const connection = {
    db: { databaseName: 'veyviz_prod_analytics', collection },
  } as unknown as Connection;
  return {
    owner: MongoOperatorFactDataOwner.fromConnection(connection, 'veyviz_prod_analytics', limits),
    perimeterFindOne,
    exactFindOne,
    aggregate,
    connection,
  };
}

describe('MongoOperatorFactDataOwner', () => {
  function v2Setup() {
    const s = setup();
    const target = { tenantId: 'tenant-a', siteId: 'site-a', cameraId: 'food-camera',
      areaId: 'geometry-a', calibrationId: 'geometry-a', calibrationVersion: 4,
      effectiveFrom: '2026-09-06T01:30:00.000Z', measurementV2: {
        measurementBindingId: 'crowd', bindingRevisionId: 'revision-a', bindingHash: 'sha256:binding-a', projectionSeq: 2,
      } };
    const row: MeasurementAnalyticsReading = { id: 'measurement-v2:food-camera:crowd',
      registryId: target.cameraId, cameraId: 'source-camera', siteId: target.siteId,
      geometryId: target.areaId, ...target.measurementV2, calibrationVersion: 4,
      measurementKind: 'occupancy', objectClass: 'person', intent: 'count_zone',
      enabled: true, currentAnalyticsEnabled: true, historyAnalyticsEnabled: true,
      value: 0, occurredAt: Date.parse('2026-09-06T01:30:55.000Z') };
    const readLastRecordedAnalytics = jest.fn().mockResolvedValue([row]);
    const owner = MongoDirectAreaFactOwner.fromConnection(s.connection, 'veyviz_prod_analytics', 2000, { readLastRecordedAnalytics });
    return { ...s, owner, row, target, readLastRecordedAnalytics };
  }

  it('reads the exact approved canonical binding and preserves zero without consulting legacy data', async () => {
    const s = v2Setup();
    await expect(s.owner.direct.read(s.target)).resolves.toMatchObject({ value: 0,
      methodVersion: 'analytics.measurement-v2.direct-area.v1', observedAt: '2026-09-06T01:30:55.000Z' });
    expect(s.readLastRecordedAnalytics).toHaveBeenCalledWith('tenant-a', ['food-camera']);
    expect(s.perimeterFindOne).not.toHaveBeenCalled();
  });

  it.each([0,300])('preserves last-recorded %s, stale quality and its exact time without using legacy data',async value=>{
    const s=v2Setup();Object.assign(s.row,{value,quality:'stale'});
    await expect(s.owner.direct.read(s.target)).resolves.toMatchObject({value,quality:'stale',
      observedAt:'2026-09-06T01:30:55.000Z',methodVersion:'analytics.measurement-v2.direct-area.v1'});
    expect(s.perimeterFindOne).not.toHaveBeenCalled();
  });

  it.each([
    { bindingHash: 'old' }, { bindingRevisionId: 'old' }, { projectionSeq: 1 },
    { registryId: 'foreign' }, { siteId: 'foreign' }, { geometryId: 'other' },
    { calibrationVersion: 3 }, { objectClass: 'vehicle' }, { measurementKind: 'queue_depth' },
    { enabled: false }, { currentAnalyticsEnabled: false }, { value: null },
    { occurredAt: Date.parse('2026-09-06T01:29:00.000Z') },
  ])('never falls back to legacy for unavailable or mismatched V2 evidence %j', async patch => {
    const s = v2Setup(); Object.assign(s.row, {quality:'stale'}, patch);
    await expect(s.owner.direct.read(s.target)).resolves.toBeNull();
    expect(s.perimeterFindOne).not.toHaveBeenCalled();
  });

  it('rejects ambiguous V2 evidence and shares only in-flight reads, never stale cached readings', async () => {
    const s = v2Setup();
    await Promise.all([s.owner.direct.read(s.target), s.owner.direct.read(s.target)]);
    expect(s.readLastRecordedAnalytics).toHaveBeenCalledTimes(1);
    s.readLastRecordedAnalytics.mockResolvedValue([s.row, { ...s.row }]);
    await expect(s.owner.direct.read(s.target)).resolves.toBeNull();
    expect(s.readLastRecordedAnalytics).toHaveBeenCalledTimes(2);
  });

  it('resolves a derived geometry through its applied calibration instead of a legacy row id', async () => {
    const s = setup();
    await s.owner.direct.read({
      tenantId: 'tenant-a',
      siteId: 'site-a',
      cameraId: 'food-camera',
      areaId: 'geometry-a',
      calibrationId: 'geometry-a',
      calibrationVersion: 4,
    });
    expect(s.perimeterFindOne).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-a',
        cameraId: 'food-camera',
        type: 'perimeter',
        polygonCalibrationId: 'geometry-a',
        calibrationVersion: 4,
        objectClass: 'person',
        aiRuleIntent: 'count_zone',
        siteId: 'site-a',
      },
      expect.objectContaining({ sort: { lastUpdated: -1, _id: -1 } }),
    );
  });

  it('reads Food Court only from the Analytics-owned direct-area row', async () => {
    const s = setup();
    await expect(
      s.owner.direct.read({
        tenantId: 'tenant-a',
        siteId: 'site-a',
        cameraId: 'food-camera',
        areaId: 'food-court',
      }),
    ).resolves.toEqual({
      tenantId: 'tenant-a',
      siteId: 'site-a',
      cameraId: 'food-camera',
      areaId: 'food-court',
      value: 87,
      observedAt: '2026-09-06T01:30:55.000Z',
      quality: 'good',
      methodVersion: 'analytics.direct-area.food-court-v4',
      calibrationId: 'food-court-v4',
    });
    expect(s.perimeterFindOne).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-a',
        cameraId: 'food-camera',
        id: 'food-court',
        type: 'perimeter',
      },
      expect.objectContaining({
        readConcern: { level: 'majority' },
        readPreference: 'primary',
        maxTimeMS: 2000,
      }),
    );
  });

  it('reads the latest accepted Main Door event by observation time and immutable tie-breaker', async () => {
    const s = setup();
    await expect(s.owner.latestCrossing.read(range)).resolves.toMatchObject({
      range,
      observedAt: '2026-09-06T01:30:58.000Z',
      entryDelta: 3,
      exitDelta: 1,
      methodVersion: 'operator-first.exact-crossing.v2',
    });
    expect(s.exactFindOne).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-a',
        $or: [{ cameraId: 'door-camera', boundaryId: 'main-door-line' }],
        observedAt: {
          $gte: new Date(range.fromInclusive),
          $lt: new Date(range.toExclusive),
        },
      },
      expect.objectContaining({ sort: { observedAt: -1, _id: -1 } }),
    );
  });

  it('uses the immutable exact ledger for 1245/1015 instead of legacy counters', async () => {
    const s = setup();
    await expect(
      s.owner.crossings.totals(
        { tenantId: 'tenant-a', allowedAssignments: range.assignments },
        range,
      ),
    ).resolves.toEqual({
      acceptedEvents: 2000,
      entryCrossings: 1245,
      exitCrossings: 1015,
    });
    expect(s.aggregate).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          $match: expect.objectContaining({ tenantId: 'tenant-a' }),
        }),
      ]),
      expect.objectContaining({
        readConcern: { level: 'majority' },
        readPreference: 'primary',
      }),
    );
  });

  it('refuses a different configured database instead of opening another storage location', () => {
    const s = setup();
    expect(() =>
      MongoOperatorFactDataOwner.fromConnection(s.connection, 'different-database', limits),
    ).toThrow('persistence_unavailable');
  });
});
