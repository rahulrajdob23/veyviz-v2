import { businessWindowForInstant } from '@veyviz/contracts/dist/operator-facts';
import type { MongoOccupancyCorrectionStore } from './occupancy-correction.store';
import { correctionConfigurationHash } from './occupancy-correction.store';
import type {
  CrossingEvidence,
  DirectAreaObservation,
  FactReadAuthority,
  MallEstimateApproval,
} from './fact-query-core';
import {
  OperatorFactSiteReader,
  type OperatorFactConfigurationOwner,
  type OperatorFactDataOwner,
} from './operator-fact-site-reader';

const now = new Date('2026-09-06T01:29:00.000Z'); // 06:59 at the saved site timezone
const limits = {
  maxIdentityBytes: 128,
  maxNamedScopes: 10,
  maxAssignments: 10,
  maxCrossingRangeMs: 86_400_000,
  directFreshnessMs: 60_000,
};
const target = { tenantId: 'tenant-a', siteId: 'site-a' };

function authority(): FactReadAuthority {
  return {
    ...target,
    siteLabel: 'Example Mall',
    policy: {
      contractVersion: 'site.business-time.v1',
      ...target,
      version: 4,
      ianaTimezone: 'Asia/Kolkata',
      businessDayStartsAt: '07:00',
      boundaryDisambiguation: 'reject',
      source: 'admin_confirmed',
      effectiveFrom: '2026-09-01T01:30:00.000Z',
      confirmedBy: 'admin-1',
    },
    areas: [{ cameraId: 'food-camera', areaId: 'food-court', label: 'Food Court' }],
    boundarySets: [
      {
        id: 'main-door',
        label: 'Main Door',
        assignments: [{ cameraId: 'door-camera', boundaryId: 'main-door-line' }],
      },
    ],
  };
}

function approval(owner = authority()): MallEstimateApproval {
  const window = businessWindowForInstant(now.toISOString(), owner.policy!);
  return {
    ...target,
    source: 'operator_confirmed',
    confirmedBy: 'admin-1',
    confirmedAt: window.startInclusive,
    timePolicyVersion: owner.policy!.version,
    boundarySetId: 'main-door',
    assignments: owner.boundarySets[0].assignments.map((assignment) => ({ ...assignment })),
    completeExteriorCoverage: true,
    nonOverlapping: true,
    openingBaseline: { value: 0, asOf: window.startInclusive },
  };
}

function setup(owner = authority(), clock = now) {
  const directReading: DirectAreaObservation = {
    ...target,
    cameraId: 'food-camera',
    areaId: 'food-court',
    value: 87,
    observedAt: '2026-09-06T01:28:55.000Z',
    quality: 'good',
    methodVersion: 'provider.direct.v2',
  };
  const readAuthority = jest.fn().mockResolvedValue({
    authority: owner,
    approvals: owner.policy ? [approval(owner)] : [],
  });
  const readCoverage = jest.fn().mockImplementation(
    async (range) =>
      ({
        range,
        siteId: target.siteId,
        timePolicyVersion: owner.policy?.version ?? 1,
        observedAt: range.toExclusive,
        completeThrough: range.toExclusive,
        quality: 'good',
        methodVersion: 'provider.exact.v2',
      }) satisfies CrossingEvidence,
  );
  const readDirect = jest.fn().mockResolvedValue(directReading);
  const totals = jest.fn().mockResolvedValue({
    acceptedEvents: 2000,
    entryCrossings: 1245,
    exitCrossings: 1015,
  });
  const readLatest = jest.fn().mockImplementation(async (range) => ({
    range,
    observedAt: '2026-09-06T01:28:55.000Z',
    entryDelta: 3,
    exitDelta: 1,
    methodVersion: 'operator-first.exact-crossing.v2',
  }));
  const configurationOwner: OperatorFactConfigurationOwner = {
    read: readAuthority,
    coverage: { read: readCoverage },
  };
  const dataOwner: OperatorFactDataOwner = {
    direct: { read: readDirect },
    crossings: { totals },
    latestCrossing: { read: readLatest },
    checkpoints: {
      readLatest: jest.fn().mockResolvedValue(null),
      seal: jest.fn(async (checkpoint) => checkpoint),
    },
  };
  return {
    reader: new OperatorFactSiteReader(configurationOwner, dataOwner, limits, () => clock),
    configurationOwner,
    dataOwner,
    readAuthority,
    readCoverage,
    readDirect,
    totals,
    readLatest,
    directReading,
  };
}

describe('OperatorFactSiteReader', () => {
  it('keeps named-area reads within camera authorization independently of the crossing assignment limit', async () => {
    const s = setup();
    const allowedCameraIds = ['food-camera', ...Array.from({ length: limits.maxAssignments }, (_, index) => 'camera-' + index)];
    const request = { ...target, allowedCameraIds };
    const result = await s.reader.current(request);
    expect(s.readAuthority).toHaveBeenCalledWith(request);
    expect(result.areas[0]).toMatchObject({ status: 'available', value: 87 });

    const duplicate = { ...target, allowedCameraIds: [...allowedCameraIds, 'food-camera'] };
    await expect(s.reader.current(duplicate)).rejects.toThrow('Invalid operator fact camera scope');
  });

  it('reuses only the supplied history-request owner snapshot and skips unrelated area reads',async()=>{
    const s=setup();
    const ownerSnapshot=await s.readAuthority();s.readAuthority.mockClear();
    const result=await s.reader.current(target,undefined,{ownerSnapshot,includeAreas:false});
    expect(result.areas).toEqual([]);expect(result.boundaries).toHaveLength(1);
    expect(s.readDirect).not.toHaveBeenCalled();expect(s.readAuthority).not.toHaveBeenCalled();
    await s.reader.current(target);
    expect(s.readAuthority).toHaveBeenCalledTimes(1);expect(s.readDirect).toHaveBeenCalledTimes(1);
  });
  it('validates a reused history-request snapshot before any counting read',async()=>{
    const s=setup();const ownerSnapshot=await s.readAuthority();
    ownerSnapshot.authority={...ownerSnapshot.authority,tenantId:'foreign'};
    await expect(s.reader.current(target,undefined,{ownerSnapshot,includeAreas:false}))
      .rejects.toThrow('mismatched customer or site');
    expect(s.readDirect).not.toHaveBeenCalled();expect(s.totals).not.toHaveBeenCalled();
  });
  it('creates coverage per current request and reuses an explicit history request reader', async () => {
    const s = setup();
    const firstRead = jest.fn(s.readCoverage.getMockImplementation()!);
    const secondRead = jest.fn(s.readCoverage.getMockImplementation()!);
    const forRead = jest.fn()
      .mockReturnValueOnce({ read: firstRead })
      .mockReturnValueOnce({ read: secondRead });
    s.configurationOwner.coverage.forRead = forRead;
    await s.reader.current(target);
    expect(firstRead).toHaveBeenCalled();
    expect(s.readCoverage).not.toHaveBeenCalled();
    await s.reader.current(target);
    expect(secondRead).toHaveBeenCalled();
    const historyRead = jest.fn(s.readCoverage.getMockImplementation()!);
    await s.reader.current(target, { read: historyRead });
    expect(historyRead).toHaveBeenCalled();
    expect(forRead).toHaveBeenCalledTimes(2);
  });

  it('keeps a newer Topology opening baseline ahead of an older saved correction', async () => {
    const owner = authority();
    owner.boundarySets[0].configurationVersion = 'approved-v2';
    const s = setup(owner);
    const approved = { ...approval(owner),
      confirmedAt: '2026-09-06T01:28:30.000Z',
      openingBaseline: { value: 100, asOf: '2026-09-06T01:28:00.000Z' } };
    s.readAuthority.mockResolvedValue({ authority: owner, approvals: [approved] });
    const corrections = { latest: jest.fn().mockResolvedValue({
      value: 10, effectiveAt: '2026-09-06T01:27:00.000Z',
      recordedAt: '2026-09-06T01:27:30.000Z', actor: 'operator',
      configurationVersion: correctionConfigurationHash([
        target.tenantId, target.siteId, 'main-door', 'approved-v2',
        'site', target.siteId, [['door-camera', 'main-door-line']],
      ]),
    }) } as unknown as MongoOccupancyCorrectionStore;
    const reader = new OperatorFactSiteReader(
      s.configurationOwner, s.dataOwner, limits, () => now, corrections,
    );
    expect((await reader.current(target)).boundaries[0].mallOccupancyEstimate)
      .toMatchObject({ status: 'available', value: 330 });
  });
  it('binds corrections to authorized source versions but preserves them across reporting changes', async () => {
    const owner = authority();
    owner.boundarySets[0].configurationVersion = 'source-v4';
    const s = setup(owner);
    const corrections = {
      latest: jest.fn().mockResolvedValue(null),
      append: jest.fn().mockResolvedValue({ revision: 1 }),
    };
    const reader = new OperatorFactSiteReader(
      s.configurationOwner,
      s.dataOwner,
      limits,
      () => now,
      corrections as unknown as MongoOccupancyCorrectionStore,
    );
    const request = { ...target, boundarySetId: 'main-door' };
    const original = await reader.correctionContext(request);
    owner.policy!.version += 1;
    owner.siteLabel = 'Renamed site';
    expect((await reader.correctionContext(request)).configurationVersion).toBe(
      original.configurationVersion,
    );
    await expect(
      reader.correctionContext({ ...request, allowedCameraIds: ['food-camera'] }),
    ).rejects.toThrow('Forbidden correction scope');
    owner.boundarySets[0].configurationVersion = 'source-v5';
    await expect(
      reader.correct({
        ...request,
        correctionId: 'correction-1',
        expectedRevision: 0,
        configurationVersion: original.configurationVersion,
        value: 0,
        effectiveAt: '2026-09-06T01:28:00.000Z',
        actor: 'operator-1',
        reason: 'Verified empty',
        evidence: 'Walk-through',
      }),
    ).rejects.toMatchObject({ code: 'revision_conflict' });
    expect(corrections.append).not.toHaveBeenCalled();
  });

  it('returns the complete Food Court and Main Door screen/report envelope', async () => {
    const s = setup();
    const result = await s.reader.current(target);
    expect(result.reportingTime).toEqual({
      status: 'available',
      ianaTimezone: 'Asia/Kolkata',
      businessDayStartsAt: '07:00',
      window: {
        businessDate: '2026-09-05',
        startInclusive: '2026-09-05T01:30:00.000Z',
        endExclusive: '2026-09-06T01:30:00.000Z',
        timezone: 'Asia/Kolkata',
        timePolicyVersion: 4,
      },
    });
    expect(result.areas[0]).toMatchObject({
      status: 'available',
      value: 87,
      metric: 'area_people_count',
      scope: { label: 'Food Court' },
    });
    expect(result.boundaries[0]).toMatchObject({
      boundarySetId: 'main-door',
      label: 'Main Door',
      latestActivity: {
        entries: { status: 'available', value: 3 },
        exits: { status: 'available', value: 1 },
      },
      businessDayTotals: {
        entries: { status: 'available', value: 1245 },
        exits: { status: 'available', value: 1015 },
      },
      mallOccupancyEstimate: { status: 'available', value: 230 },
    });
    expect(result.boundaries[0].mallOccupancyEstimate.value).not.toBe(4);
  });

  it('keeps a true zero and does not turn missing setup into zero', async () => {
    const zero = setup();
    zero.readDirect.mockResolvedValue({ ...zero.directReading, value: 0 });
    expect((await zero.reader.current(target)).areas[0]).toMatchObject({
      status: 'available',
      value: 0,
    });

    const missingOwner = authority();
    missingOwner.policy = null;
    const missing = setup(missingOwner);
    const result = await missing.reader.current(target);
    expect(result.reportingTime).toMatchObject({
      status: 'unavailable',
      reason: 'site_time_policy_missing',
    });
    expect(result.areas[0]).toMatchObject({
      status: 'available',
      value: 87,
    });
  });

  it('keeps Food Court 87 when the saved reporting day crosses 07:00', async () => {
    const before = setup(authority(), new Date('2026-09-06T01:29:00.000Z'));
    before.readDirect.mockResolvedValue({
      ...before.directReading,
      observedAt: '2026-09-06T01:28:55.000Z',
    });
    const after = setup(authority(), new Date('2026-09-06T01:31:00.000Z'));
    after.readDirect.mockResolvedValue({
      ...after.directReading,
      observedAt: '2026-09-06T01:30:55.000Z',
    });
    const cameraScope = { ...target, allowedCameraIds: ['food-camera'] };
    const beforeResult = await before.reader.current(cameraScope);
    const afterResult = await after.reader.current(cameraScope);
    expect(beforeResult.areas[0]).toMatchObject({ status: 'available', value: 87 });
    expect(afterResult.areas[0]).toMatchObject({ status: 'available', value: 87 });
    expect(beforeResult.reportingTime.window?.businessDate).toBe('2026-09-05');
    expect(afterResult.reportingTime.window?.businessDate).toBe('2026-09-06');
  });

  it('applies the caller camera scope before any data read', async () => {
    const s = setup();
    const result = await s.reader.current({ ...target, allowedCameraIds: ['food-camera'] });
    expect(result.areas).toHaveLength(1);
    expect(result.boundaries).toEqual([]);
    expect(s.totals).not.toHaveBeenCalled();
    expect(s.readLatest).not.toHaveBeenCalled();
    expect(s.readAuthority).toHaveBeenCalledWith({
      ...target,
      allowedCameraIds: ['food-camera'],
    });
  });

  it('ignores a browser display timezone and keeps owner reporting totals unchanged', async () => {
    const s = setup();
    const first = await s.reader.current(target);
    const second = await s.reader.current({
      ...target,
      displayTimezone: 'America/New_York',
    } as typeof target);
    expect(second).toEqual(first);
    expect(s.readAuthority).toHaveBeenLastCalledWith(target);
  });

  it('refuses an owner response for a different customer before reading data', async () => {
    const s = setup();
    s.readAuthority.mockResolvedValue({
      authority: { ...authority(), tenantId: 'tenant-b' },
      approvals: [],
    });
    await expect(s.reader.current(target)).rejects.toThrow('mismatched customer or site');
    expect(s.readDirect).not.toHaveBeenCalled();
    expect(s.totals).not.toHaveBeenCalled();
  });
});
