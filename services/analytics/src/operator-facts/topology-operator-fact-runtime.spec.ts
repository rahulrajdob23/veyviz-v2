import type { Connection } from 'mongoose';
import {
  loadExactCrossingAdapterConfig,
  type ExactCrossingAdapterConfig,
} from '../operator-first/exact-crossing-bridge-adapter';
import type { CrossingRange, ExactCrossingLedger } from '../operator-first/exact-crossing-ledger';
import {
  SealedR1aFixtureCoverageOwner,
  buildTopologyBackedOperatorFactReader,
} from './topology-operator-fact-runtime';
import type { OperatorFactConfigurationOwner } from './operator-fact-site-reader';

const ANALYTICS_DATABASE = 'veyviz_prod_analytics';

it('accepts a v2 live source configuration without finite fixture claims', () => {
  const { coverage, ownerDatabaseName, ...base } = sealedFixtureConfig();
  const config = { ...base, contractVersion: 2,
    assignments: base.assignments.map((row) => ({ ...row, allowedContractVersions: [2] })) };
  const loaded = loadExactCrossingAdapterConfig({
    ANALYTICS_EXACT_CROSSING_ENABLED: 'true',
    ANALYTICS_EXACT_CROSSING_CONFIG_FILE: 'fixture.json',
    ANALYTICS_EXACT_CROSSING_CONFIG_MAX_BYTES: '100000',
    ANALYTICS_MONGO_DB: ANALYTICS_DATABASE,
  }, () => Buffer.from(JSON.stringify(config)));
  expect(loaded).toMatchObject({ contractVersion: 2, ownerDatabaseName: ANALYTICS_DATABASE });
  expect(loaded?.coverage).toBeUndefined();
  expect(coverage).toBeDefined();
  expect(ownerDatabaseName).toBeDefined();
});

function connectionWith(perimeterRow: unknown = null) {
  const findOne = jest.fn().mockResolvedValue(perimeterRow);
  const collection = jest.fn((name: string) =>
    name === 'occupancy_corrections' ? { findOne: jest.fn().mockResolvedValue(null) } : { findOne },
  );
  return {
    connection: {
      db: { databaseName: ANALYTICS_DATABASE, collection },
    } as unknown as Connection,
    collection,
    findOne,
  };
}

function sealedFixtureConfig(): ExactCrossingAdapterConfig {
  return {
    ownerDatabaseName: 'analytics-owner',
    contractVersion: 1,
    maxItemsPerMessage: 10,
    registryMaxEntries: 10,
    limits: {
      maxIdentityBytes: 512,
      maxAssignments: 10,
      maxRangeMs: 86_400_000,
      maxPageSize: 100,
      maxAggregateEvents: 2_000,
      queryTimeoutMs: 3_000,
    },
    assignments: [
      {
        tenantId: 'test1',
        publisherId: 'r1a-publisher',
        publisherGeneration: 'gen_0123456789abcdef0123456789abcdef',
        sourceStream: 'tenant:test1:publisher:r1a-user:analytics:footfall',
        canonicalCameraId: 'r1a-main-door-camera',
        itemKey: 'r1a-main-door-line',
        boundaryId: 'r1a-main-door-line',
        allowedContractVersions: [1],
      },
    ],
    consumer: {
      group: 'veyviz-r1a-exact-r1a-test-run',
      startId: '1000-0',
      readCount: 10,
      blockMs: 100,
      reclaimIdleMs: 1_000,
      reclaimCount: 10,
      maxReclaimPages: 2,
      retryBackoffMs: 100,
    },
    coverage: {
      contractVersion: 'r1a.finite-fixture-coverage.v1',
      status: 'sealed',
      fixtureRunId: 'r1a-test-run',
      approvalDigest: 'a'.repeat(64),
      tenantId: 'test1',
      siteId: 'r1a-test-mall',
      timePolicyVersion: 1,
      fromInclusive: '2026-09-09T01:30:00.000Z',
      publisherId: 'r1a-publisher',
      publisherGeneration: 'gen_0123456789abcdef0123456789abcdef',
      sourceStream: 'tenant:test1:publisher:r1a-user:analytics:footfall',
      consumerStartId: '1000-0',
      expectedReceipts: [
        {
          sourceEventId: 'r1a-test-run:base',
          cameraId: 'r1a-main-door-camera',
          boundaryId: 'r1a-main-door-line',
          observedAt: '2026-09-09T12:00:00.000Z',
          entryDelta: 1242,
          exitDelta: 1014,
        },
        {
          sourceEventId: 'r1a-test-run:latest',
          cameraId: 'r1a-main-door-camera',
          boundaryId: 'r1a-main-door-line',
          observedAt: '2026-09-09T12:01:00.000Z',
          entryDelta: 3,
          exitDelta: 1,
        },
      ],
      seal: {
        sealedAt: '2026-09-09T12:02:00.000Z',
        publisherFence: {
          status: 'revoked',
          observedAt: '2026-09-09T12:01:30.000Z',
          credentialRejected: true,
        },
        consumerDrain: {
          observedAt: '2026-09-09T12:01:45.000Z',
          pendingCount: 0,
          lastDeliveredId: '2000-2',
          tailId: '2000-2',
        },
      },
    },
  };
}

function coverageRequest() {
  return {
    tenantId: 'test1',
    siteId: 'r1a-test-mall',
    timePolicyVersion: 1,
    assignments: [{ cameraId: 'r1a-main-door-camera', boundaryId: 'r1a-main-door-line' }],
    fromInclusive: '2026-09-09T01:30:00.000Z',
    toExclusive: '2026-09-09T12:03:00.000Z',
  };
}

function expectedTotals(config: ExactCrossingAdapterConfig, range: CrossingRange) {
  const receipts = config.coverage!.expectedReceipts.filter(
    (receipt) =>
      Date.parse(receipt.observedAt) >= Date.parse(range.fromInclusive) &&
      Date.parse(receipt.observedAt) < Date.parse(range.toExclusive),
  );
  return {
    acceptedEvents: receipts.length,
    entryCrossings: receipts.reduce((total, receipt) => total + receipt.entryDelta, 0),
    exitCrossings: receipts.reduce((total, receipt) => total + receipt.exitDelta, 0),
  };
}

describe('Topology-backed operator-fact runtime', () => {
  it('still returns the saved site clock while count owner records are unavailable', async () => {
    const owner: OperatorFactConfigurationOwner = {
      read: jest.fn().mockResolvedValue({
        authority: {
          tenantId: 'tenant-a',
          siteId: 'site-a',
          siteLabel: 'Example Mall',
          policy: {
            contractVersion: 'site.business-time.v1',
            tenantId: 'tenant-a',
            siteId: 'site-a',
            version: 2,
            ianaTimezone: 'Asia/Kolkata',
            businessDayStartsAt: '07:00',
            boundaryDisambiguation: 'reject',
            source: 'admin_confirmed',
            effectiveFrom: '2026-09-01T01:30:00.000Z',
            confirmedBy: 'admin-a',
          },
          areas: [],
          boundarySets: [],
        },
        approvals: [],
      }),
      coverage: { read: jest.fn().mockResolvedValue(null) },
    };
    const reader = buildTopologyBackedOperatorFactReader(owner, connectionWith().connection, {
      ANALYTICS_EXACT_CROSSING_ENABLED: 'false',
    });

    const result = await reader.current({ tenantId: 'tenant-a', siteId: 'site-a' });
    expect(result.siteLabel).toBe('Example Mall');
    expect(result.reportingTime).toMatchObject({
      status: 'available',
      ianaTimezone: 'Asia/Kolkata',
      businessDayStartsAt: '07:00',
    });
    expect(result.areas).toEqual([]);
    expect(result.boundaries).toEqual([]);
  });

  it('returns reporting time unavailable when the site has no saved policy', async () => {
    const owner: OperatorFactConfigurationOwner = {
      read: jest.fn().mockResolvedValue({
        authority: {
          tenantId: 'tenant-a',
          siteId: 'site-a',
          siteLabel: 'Example Mall',
          policy: null,
          areas: [],
          boundarySets: [],
        },
        approvals: [],
      }),
      coverage: { read: jest.fn().mockResolvedValue(null) },
    };
    const reader = buildTopologyBackedOperatorFactReader(owner, connectionWith().connection, {});

    await expect(reader.current({ tenantId: 'tenant-a', siteId: 'site-a' })).resolves.toMatchObject(
      {
        siteLabel: 'Example Mall',
        reportingTime: { status: 'unavailable', reason: 'site_time_policy_missing' },
        areas: [],
        boundaries: [],
      },
    );
  });

  it('keeps a normal Food Court count available while exact Main Door facts stay closed', async () => {
    const observedAt = new Date(Date.now() - 1_000).toISOString();
    const mongo = connectionWith({
      latestCount: 87,
      lastUpdated: Date.parse(observedAt),
      polygonCalibrationId: 'food-court-v4',
    });
    const owner: OperatorFactConfigurationOwner = {
      read: jest.fn().mockResolvedValue({
        authority: {
          tenantId: 'tenant-a',
          siteId: 'site-a',
          siteLabel: 'Example Mall',
          policy: {
            contractVersion: 'site.business-time.v1',
            tenantId: 'tenant-a',
            siteId: 'site-a',
            version: 2,
            ianaTimezone: 'Asia/Kolkata',
            businessDayStartsAt: '07:00',
            boundaryDisambiguation: 'reject',
            source: 'admin_confirmed',
            effectiveFrom: '2026-09-01T01:30:00.000Z',
            confirmedBy: 'admin-a',
          },
          areas: [{ cameraId: 'food-camera', areaId: 'food-court', label: 'Food Court' }],
          boundarySets: [
            {
              id: 'main-door',
              label: 'Main Door',
              assignments: [{ cameraId: 'door-camera', boundaryId: 'main-door-line' }],
            },
          ],
        },
        approvals: [],
      }),
      coverage: { read: jest.fn().mockResolvedValue(null) },
    };
    const reader = buildTopologyBackedOperatorFactReader(owner, mongo.connection, {
      ANALYTICS_EXACT_CROSSING_ENABLED: 'false',
    });

    const result = await reader.current({ tenantId: 'tenant-a', siteId: 'site-a' });

    expect(result.areas).toEqual([
      expect.objectContaining({
        metric: 'area_people_count',
        status: 'available',
        value: 87,
        quality: { state: 'good' },
        observedAt,
        source: expect.objectContaining({ exactness: 'direct_observation' }),
      }),
    ]);
    expect(result.boundaries).toHaveLength(1);
    expect(result.boundaries[0]).toMatchObject({
      latestActivity: {
        // Disabled exact storage is independently unavailable; missing daily coverage is not its cause.
        entries: { status: 'unavailable', value: null, reason: 'crossing_store_unavailable' },
        exits: { status: 'unavailable', value: null, reason: 'crossing_store_unavailable' },
      },
      businessDayTotals: {
        entries: { status: 'unavailable', value: null, reason: 'crossing_coverage_missing' },
        exits: { status: 'unavailable', value: null, reason: 'crossing_coverage_missing' },
      },
      mallOccupancyEstimate: {
        status: 'unavailable',
        value: null,
        reason: 'crossing_coverage_missing',
      },
    });
    expect(mongo.collection).toHaveBeenCalledTimes(2);
    expect(mongo.collection).toHaveBeenCalledWith('perimeters');
  });

  it('refuses a normal-area reader connected to any database outside Analytics authority', () => {
    const owner: OperatorFactConfigurationOwner = {
      read: jest.fn(),
      coverage: { read: jest.fn().mockResolvedValue(null) },
    };
    const connection = {
      db: { databaseName: 'different-database', collection: jest.fn() },
    } as unknown as Connection;

    expect(() =>
      buildTopologyBackedOperatorFactReader(owner, connection, {
        ANALYTICS_EXACT_CROSSING_ENABLED: 'false',
      }),
    ).toThrow('persistence_unavailable');
  });

  it('attests prior and later empty subranges after every durable receipt and exact total agree', async () => {
    const config = sealedFixtureConfig();
    const ledger = {
      readReceipt: jest.fn().mockResolvedValue({
        ledgerId: 'a'.repeat(64),
        contentDigest: 'b'.repeat(64),
        acceptedAt: '2026-09-09T12:01:30.000Z',
      }),
      totals: jest
        .fn()
        .mockImplementation(async (_access: unknown, range: CrossingRange) =>
          expectedTotals(config, range),
        ),
    } as unknown as ExactCrossingLedger;
    const owner = new SealedR1aFixtureCoverageOwner(ledger, config);

    await expect(owner.read(coverageRequest())).resolves.toEqual({
      range: {
        tenantId: 'test1',
        assignments: [{ cameraId: 'r1a-main-door-camera', boundaryId: 'r1a-main-door-line' }],
        fromInclusive: '2026-09-09T01:30:00.000Z',
        toExclusive: '2026-09-09T12:03:00.000Z',
      },
      siteId: 'r1a-test-mall',
      timePolicyVersion: 1,
      observedAt: '2026-09-09T12:03:00.000Z',
      completeThrough: '2026-09-09T12:03:00.000Z',
      quality: 'good',
      methodVersion: 'r1a.finite-fixture-coverage.v1',
    });

    const priorReportingDay = {
      ...coverageRequest(),
      toExclusive: '2026-09-10T01:30:00.000Z',
    };
    await expect(owner.read(priorReportingDay)).resolves.toMatchObject({
      range: {
        tenantId: priorReportingDay.tenantId,
        assignments: priorReportingDay.assignments,
        fromInclusive: priorReportingDay.fromInclusive,
        toExclusive: priorReportingDay.toExclusive,
      },
      observedAt: priorReportingDay.toExclusive,
      completeThrough: priorReportingDay.toExclusive,
      quality: 'good',
    });

    const emptyNextDay = {
      ...coverageRequest(),
      fromInclusive: '2026-09-10T01:30:00.000Z',
      toExclusive: '2026-09-10T01:31:00.000Z',
    };
    await expect(owner.read(emptyNextDay)).resolves.toMatchObject({
      range: {
        tenantId: emptyNextDay.tenantId,
        assignments: emptyNextDay.assignments,
        fromInclusive: emptyNextDay.fromInclusive,
        toExclusive: emptyNextDay.toExclusive,
      },
      observedAt: emptyNextDay.toExclusive,
      completeThrough: emptyNextDay.toExclusive,
      quality: 'good',
    });

    expect(ledger.totals).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      expect.objectContaining({
        fromInclusive: priorReportingDay.fromInclusive,
        toExclusive: priorReportingDay.toExclusive,
      }),
    );
    expect(ledger.totals).toHaveBeenNthCalledWith(
      3,
      expect.anything(),
      expect.objectContaining({
        fromInclusive: emptyNextDay.fromInclusive,
        toExclusive: emptyNextDay.toExclusive,
      }),
    );
    expect((ledger.readReceipt as jest.Mock).mock.calls).toHaveLength(6);
  });

  it('keeps fixture coverage unavailable while collecting, on a scope mismatch, or on receipt drift', async () => {
    const config = sealedFixtureConfig();
    const ledger = {
      readReceipt: jest.fn().mockResolvedValue({ ledgerId: 'a'.repeat(64) }),
      totals: jest.fn().mockResolvedValue({
        acceptedEvents: 2,
        entryCrossings: 1245,
        exitCrossings: 1015,
      }),
    } as unknown as ExactCrossingLedger;

    config.coverage!.status = 'collecting';
    config.coverage!.seal = null;
    await expect(
      new SealedR1aFixtureCoverageOwner(ledger, config).read(coverageRequest()),
    ).resolves.toBeNull();
    expect(ledger.readReceipt).not.toHaveBeenCalled();

    const sealed = sealedFixtureConfig();
    const owner = new SealedR1aFixtureCoverageOwner(ledger, sealed);
    await expect(owner.read({ ...coverageRequest(), siteId: 'other-site' })).resolves.toBeNull();
    await expect(
      owner.read({
        ...coverageRequest(),
        fromInclusive: '2026-09-09T01:29:59.999Z',
      }),
    ).resolves.toBeNull();
    await expect(
      owner.read({
        ...coverageRequest(),
        toExclusive: '2026-09-09T12:01:59.999Z',
      }),
    ).resolves.toBeNull();
    await expect(
      owner.read({ ...coverageRequest(), fromInclusive: 'not-an-instant' }),
    ).resolves.toBeNull();
    await expect(
      owner.read({
        ...coverageRequest(),
        fromInclusive: coverageRequest().toExclusive,
      }),
    ).resolves.toBeNull();
    (ledger.readReceipt as jest.Mock).mockResolvedValueOnce(null);
    await expect(owner.read(coverageRequest())).resolves.toBeNull();
    (ledger.readReceipt as jest.Mock).mockResolvedValue({ ledgerId: 'a'.repeat(64) });
    (ledger.totals as jest.Mock).mockResolvedValueOnce({
      acceptedEvents: 3,
      entryCrossings: 1246,
      exitCrossings: 1015,
    });
    await expect(owner.read(coverageRequest())).resolves.toBeNull();
  });
});
