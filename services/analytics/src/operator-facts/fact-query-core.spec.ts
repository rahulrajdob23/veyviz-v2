import { OperatorFactSchema, businessWindowForDate } from '@veyviz/contracts/dist/operator-facts';
import {
  FactQueryCore,
  FactQueryError,
  type FactQueryPorts,
  type FactReadAuthority,
  type CrossingEvidence,
  type DirectAreaObservation,
  type MallEstimateApproval,
} from './fact-query-core';
import type {
  ReportingDayCheckpoint,
  ReportingDayCheckpointScope,
} from './reporting-day-checkpoint.store';

const now = new Date('2026-09-06T07:01:00.000Z');
const target = { tenantId: 'tenant-a', siteId: 'site-a' };
const directRequest = { ...target, cameraId: 'camera-1', areaId: 'food-court' };
const crossingRequest = { ...target, boundarySetId: 'exterior', businessDate: '2026-09-05' };
const targetWithBoundary = () => ({ ...target, boundarySetId: 'exterior' });
const limits = {
  maxIdentityBytes: 128,
  maxNamedScopes: 10,
  maxAssignments: 10,
  maxCrossingRangeMs: 86_400_000,
  directFreshnessMs: 60_000,
};
function authority(): FactReadAuthority {
  return {
    ...target,
    siteLabel: 'Example Mall',
    policy: {
      contractVersion: 'site.business-time.v1',
      ...target,
      version: 1,
      ianaTimezone: 'UTC',
      businessDayStartsAt: '07:00',
      boundaryDisambiguation: 'reject',
      source: 'admin_confirmed',
      effectiveFrom: '2020-01-01T00:00:00Z',
      confirmedBy: 'admin-1',
    },
    areas: [{ cameraId: 'camera-1', areaId: 'food-court', label: 'Food Court' }],
    boundarySets: [
      {
        id: 'exterior',
        label: 'Confirmed exterior doors',
        assignments: [
          { cameraId: 'camera-1', boundaryId: 'door-1' },
          { cameraId: 'camera-2', boundaryId: 'door-2' },
        ],
      },
    ],
  };
}
function approval(owner = authority()): MallEstimateApproval {
  const window = businessWindowForDate(crossingRequest.businessDate, owner.policy!);
  return {
    tenantId: owner.tenantId,
    siteId: owner.siteId,
    source: 'operator_confirmed',
    confirmedBy: 'admin-1',
    confirmedAt: '2026-09-05T07:00:00Z',
    timePolicyVersion: 1,
    boundarySetId: 'exterior',
    assignments: owner.boundarySets[0].assignments.map((a) => ({ ...a })),
    completeExteriorCoverage: true,
    nonOverlapping: true,
    openingBaseline: { value: 0, asOf: window.startInclusive },
  };
}
function checkpointScopeKey(scope: ReportingDayCheckpointScope) {
  return JSON.stringify([
    scope.tenantId,
    scope.siteId,
    scope.boundarySetId,
    [...scope.assignments].sort((left, right) => {
      const a = JSON.stringify(left);
      const b = JSON.stringify(right);
      return a < b ? -1 : a > b ? 1 : 0;
    }),
    scope.timePolicyVersion,
    scope.ianaTimezone,
    scope.businessDayStartsAt,
    scope.approvalConfirmedBy,
    scope.approvalConfirmedAt,
    scope.baselineValue,
    scope.baselineAt,
  ]);
}
function setup(
  owner = authority(),
  clock = () => now,
  queryLimits = limits,
  durableCheckpoints: ReportingDayCheckpoint[] = [],
  cutoff?: string | null,
) {
  const reading: DirectAreaObservation = {
    ...directRequest,
    value: 87,
    observedAt: '2026-09-06T07:00:55.000Z',
    quality: 'good',
    methodVersion: 'provider.direct.v2',
  };
  const direct = jest
    .fn<
      ReturnType<FactQueryPorts['direct']['read']>,
      Parameters<FactQueryPorts['direct']['read']>
    >()
    .mockResolvedValue(reading);
  const totals = jest
    .fn<
      ReturnType<FactQueryPorts['crossings']['totals']>,
      Parameters<FactQueryPorts['crossings']['totals']>
    >()
    .mockResolvedValue({ acceptedEvents: 3, entryCrossings: 3, exitCrossings: 1 });
  const coverage = jest
    .fn<
      ReturnType<FactQueryPorts['coverage']['read']>,
      Parameters<FactQueryPorts['coverage']['read']>
    >()
    .mockImplementation(async (range) => ({
      range,
      siteId: range.siteId,
      timePolicyVersion: range.timePolicyVersion,
      observedAt: range.toExclusive,
      completeThrough: range.toExclusive,
      quality: 'good',
      methodVersion: 'provider.exact.v2',
    }));
  const latestCrossing = jest
    .fn<
      ReturnType<FactQueryPorts['latestCrossing']['read']>,
      Parameters<FactQueryPorts['latestCrossing']['read']>
    >()
    .mockImplementation(async (range) => ({
      range,
      observedAt: '2026-09-06T06:59:59.000Z',
      entryDelta: 3,
      exitDelta: 1,
      methodVersion: 'operator-first.exact-crossing.v2',
    }));
  const readLatest = jest.fn(async (scope: ReportingDayCheckpointScope, atOrBefore: string) => {
    const limit = Date.parse(atOrBefore);
    const found =
      durableCheckpoints
        .filter(
          (checkpoint) =>
            checkpointScopeKey(checkpoint) === checkpointScopeKey(scope) &&
            Date.parse(checkpoint.checkpointAt) <= limit,
        )
        .sort((left, right) => Date.parse(right.checkpointAt) - Date.parse(left.checkpointAt))[0] ??
      null;
    return found ? { ...found, assignments: found.assignments.map((item) => ({ ...item })) } : null;
  });
  const seal = jest.fn(async (checkpoint: ReportingDayCheckpoint) => {
    const existing = durableCheckpoints.find(
      (candidate) =>
        checkpointScopeKey(candidate) === checkpointScopeKey(checkpoint) &&
        candidate.checkpointAt === checkpoint.checkpointAt,
    );
    if (existing)
      return { ...existing, assignments: existing.assignments.map((item) => ({ ...item })) };
    const saved = {
      ...checkpoint,
      assignments: checkpoint.assignments.map((item) => ({ ...item })),
    };
    durableCheckpoints.push(saved);
    return { ...saved, assignments: saved.assignments.map((item) => ({ ...item })) };
  });
  const core = new FactQueryCore(
    {
      direct: { read: direct },
      crossings: { totals },
      latestCrossing: { read: latestCrossing },
      checkpoints: { readLatest, seal },
      coverage: { read: coverage, ...(cutoff === undefined ? {} : { latest: async () => cutoff }) },
    },
    queryLimits,
    clock,
  );
  return {
    core,
    owner,
    direct,
    totals,
    coverage,
    latestCrossing,
    reading,
    readLatest,
    seal,
    durableCheckpoints,
  };
}
function unavailable(fact: unknown, reason: string) {
  expect(OperatorFactSchema.parse(fact)).toMatchObject({
    status: 'unavailable',
    value: null,
    reason,
  });
}
async function evidenceOverride(
  s: ReturnType<typeof setup>,
  modify: (value: CrossingEvidence) => CrossingEvidence,
) {
  const original = s.coverage.getMockImplementation()!;
  s.coverage.mockImplementation(async (range) => modify((await original(range))!));
}

describe('pure operator fact query core', () => {
  it('passes approved V2 binding identity to the Analytics reader without changing direct-area scope', async () => {
    const s = setup();
    const measurementV2 = { measurementBindingId: 'crowd', bindingRevisionId: 'revision-a',
      bindingHash: 'sha256:binding-a', projectionSeq: 2 };
    Object.assign(s.owner.areas[0], { measurementV2, calibrationVersion: 4, calibrationId: 'geometry-a' });
    Object.assign(s.reading, { calibrationVersion: 4, calibrationId: 'geometry-a', value: 0 });
    await expect(s.core.directArea(s.owner, directRequest)).resolves.toMatchObject({ status: 'available', value: 0 });
    expect(s.direct).toHaveBeenCalledWith(expect.objectContaining({ ...directRequest, measurementV2 }));
  });

  it.each([null, { ...approval(), openingBaseline: null }])('keeps exact directional totals available without an opening count %j', async approved => {
    const s = setup();
    s.latestCrossing.mockImplementation(async range => ({ range,
      observedAt: '2026-09-06T07:00:30.000Z', entryDelta: 3, exitDelta: 1,
      methodVersion: 'operator-first.exact-crossing.v2' }));
    const result = await s.core.currentCrossings(s.owner, targetWithBoundary(), approved);
    expect(result.entries).toMatchObject({ status: 'available', value: 3 });
    expect(result.exits).toMatchObject({ status: 'available', value: 1 });
    expect(result.latestEntries).toMatchObject({ status: 'available', value: 3 });
    expect(result.mallEstimate).toMatchObject({ status: 'unavailable', value: null,
      reason: approved ? 'opening_baseline_missing' : 'exterior_configuration_missing' });
  });

  it('uses verified source cutoff for current site balance instead of wall clock', async () => {
    const cutoff = '2026-09-06T07:00:45.000Z';
    const s = setup(authority(), () => now, limits, [], cutoff);
    s.latestCrossing.mockImplementation(async (range) => ({
      range, observedAt: '2026-09-06T07:00:30.000Z', entryDelta: 3,
      exitDelta: 1, methodVersion: 'operator-first.exact-crossing.v2',
    }));
    const approved = { ...approval(s.owner),
      openingBaseline: { value: 10, asOf: '2026-09-06T07:00:00.000Z' } };
    const result = await s.core.currentCrossings(s.owner, targetWithBoundary(), approved);
    expect(result.mallEstimate).toMatchObject({ status: 'available', value: 12, observedAt: cutoff });
    expect(s.totals).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ toExclusive: cutoff }));
  });

  it.each([0,300])('retains a qualified balance %s at the old source cutoff after entrances stop', async value => {
    const readAt = new Date('2026-09-06T07:10:00.000Z');
    const cutoff='2026-09-06T07:04:00.000Z';
    const s = setup(authority(), () => readAt, limits, [], cutoff);
    s.totals.mockResolvedValue({acceptedEvents:0,entryCrossings:0,exitCrossings:0});
    s.latestCrossing.mockResolvedValue(null);
    const result = await s.core.currentCrossings(s.owner, targetWithBoundary(), {
      ...approval(s.owner),
      openingBaseline: { value, asOf: '2026-09-06T07:00:00.000Z' },
    });
    expect(OperatorFactSchema.parse(result.mallEstimate)).toMatchObject({status:'available',value,observedAt:cutoff,
      quality:{state:'stale',reason:'crossing_coverage_stale'},source:{exactness:'exact_post_cutover'}});
    expect(result.entries).toMatchObject({status:'available',value:0,observedAt:cutoff,quality:{state:'stale'}});
    expect(s.totals).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({toExclusive:cutoff}));
  });
  it('keeps stale post-start balance separate from missing day coverage and preserves recorded movement zero',async()=>{
    const cutoff='2026-09-06T07:04:00.000Z',baselineAt='2026-09-06T07:00:20.000Z';
    const s=setup(authority(),()=>new Date('2026-09-06T07:10:00.000Z'),limits,[],cutoff);
    const original=s.coverage.getMockImplementation()!;
    s.coverage.mockImplementation(async range=>range.fromInclusive<baselineAt?null:original(range));
    s.latestCrossing.mockImplementation(async range=>({range,observedAt:'2026-09-06T07:03:00.000Z',
      entryDelta:0,exitDelta:1,methodVersion:'operator-first.exact-crossing.v2'}));
    const result=await s.core.currentCrossings(s.owner,targetWithBoundary(),{
      ...approval(s.owner),openingBaseline:{value:10,asOf:baselineAt},
    });
    expect(result.mallEstimate).toMatchObject({status:'available',value:12,observedAt:cutoff,quality:{state:'stale'}});
    unavailable(result.entries,'crossing_coverage_missing');
    expect(result.latestEntries).toMatchObject({status:'available',value:0,quality:{state:'stale'}});
  });
  it.each([0,300])('retains approved %s exactly at a stopped cutoff despite earlier day gaps',async value=>{
    const cutoff='2026-09-06T07:04:00.000Z';
    const s=setup(authority(),()=>new Date('2026-09-06T07:10:00.000Z'),limits,[],cutoff);
    s.coverage.mockResolvedValue(null);s.latestCrossing.mockResolvedValue(null);
    const result=await s.core.currentCrossings(s.owner,targetWithBoundary(),{
      ...approval(s.owner),openingBaseline:{value,asOf:cutoff},
    });
    expect(OperatorFactSchema.parse(result.mallEstimate)).toMatchObject({status:'available',value,
      observedAt:cutoff,quality:{state:'stale',reason:'crossing_coverage_stale'}});
    unavailable(result.entries,'crossing_coverage_missing');unavailable(result.exits,'crossing_coverage_missing');
    expect(s.coverage).toHaveBeenCalledTimes(1);expect(s.totals).not.toHaveBeenCalled();
  });
  it('does not move a later approved baseline back to the last processed cutoff',async()=>{
    const cutoff='2026-09-06T07:04:00.000Z';
    const s=setup(authority(),()=>new Date('2026-09-06T07:10:00.000Z'),limits,[],cutoff);
    s.coverage.mockResolvedValue(null);s.latestCrossing.mockResolvedValue(null);
    const result=await s.core.currentCrossings(s.owner,targetWithBoundary(),{
      ...approval(s.owner),openingBaseline:{value:0,asOf:'2026-09-06T07:04:00.001Z'},
    });
    unavailable(result.mallEstimate,'crossing_coverage_missing');expect(s.totals).not.toHaveBeenCalled();
  });
  it('does not substitute an unqualified or unauthorized balance merely because the cutoff is stale',async()=>{
    const s=setup(authority(),()=>new Date('2026-09-06T07:10:00.000Z'),limits,[],'2026-09-06T07:04:00.000Z');
    s.coverage.mockResolvedValue(null);
    const approved={...approval(s.owner),openingBaseline:{value:10,asOf:'2026-09-06T07:00:00.000Z'}};
    unavailable((await s.core.currentCrossings(s.owner,targetWithBoundary(),approved)).mallEstimate,'crossing_coverage_missing');
    await expect(s.core.currentCrossings(s.owner,targetWithBoundary(),{...approved,tenantId:'foreign'}))
      .rejects.toMatchObject({code:'scope_mismatch'});
  });
  it.each<[string,string,number]>([
    ['2026-09-07T07:00:01.000Z','2026-09-06T07:04:00.000Z',300],
    ['2026-09-09T07:10:00.000Z','2026-09-06T07:04:00.000Z',0],
    ['2026-09-07T07:00:01.000Z','2026-09-07T07:00:00.000Z',0],
  ])('retains the original reporting day across rollover/outage (%s, cutoff %s, value %s)',async(readAt,cutoff,value)=>{
    const s=setup(authority(),()=>new Date(readAt),limits,[],cutoff);
    s.totals.mockResolvedValue({acceptedEvents:0,entryCrossings:0,exitCrossings:0});
    s.latestCrossing.mockResolvedValue(null);
    const result=await s.core.currentCrossings(s.owner,targetWithBoundary(),{
      ...approval(s.owner),openingBaseline:{value,asOf:'2026-09-06T07:00:00.000Z'},
    });
    expect(OperatorFactSchema.parse(result.mallEstimate)).toMatchObject({status:'available',value,
      observedAt:cutoff,businessDate:'2026-09-06',timezone:'UTC',timePolicyVersion:1,
      quality:{state:'stale',reason:'crossing_coverage_stale'}});
    expect(result.window?.businessDate).toBe(readAt.slice(0,10));
    unavailable(result.entries,'crossing_coverage_missing');
    expect(result.entries.businessDate).toBe(result.window?.businessDate);
    expect(s.totals).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({
      fromInclusive:'2026-09-06T07:00:00.000Z',toExclusive:cutoff,
    }));
  });
  it('does not reuse a cutoff from before the current reporting policy or a future cutoff',async()=>{
    const s=setup(authority(),()=>new Date('2026-09-07T07:10:00.000Z'),limits,[],'2026-09-06T07:04:00.000Z');
    s.owner.policy!.effectiveFrom='2026-09-07T07:00:00.000Z';
    unavailable((await s.core.currentCrossings(s.owner,targetWithBoundary())).mallEstimate,'business_window_unavailable');
    expect(s.totals).not.toHaveBeenCalled();
    const future=setup(authority(),()=>now,limits,[],'2026-09-07T07:04:00.000Z');
    unavailable((await future.core.currentCrossings(future.owner,targetWithBoundary())).mallEstimate,'crossing_coverage_missing');
    expect(future.totals).not.toHaveBeenCalled();
  });
  it('retains Aluva-style 07:00 Asia/Kolkata reporting metadata after rollover',async()=>{
    const owner=authority();owner.policy!.ianaTimezone='Asia/Kolkata';
    const cutoff='2026-09-06T01:34:00.000Z';
    const s=setup(owner,()=>new Date('2026-09-07T01:30:01.000Z'),limits,[],cutoff);
    s.totals.mockResolvedValue({acceptedEvents:0,entryCrossings:0,exitCrossings:0});s.latestCrossing.mockResolvedValue(null);
    const result=await s.core.currentCrossings(owner,targetWithBoundary(),{
      ...approval(owner),openingBaseline:{value:300,asOf:'2026-09-06T01:30:00.000Z'},
    });
    expect(result.mallEstimate).toMatchObject({status:'available',value:300,observedAt:cutoff,
      businessDate:'2026-09-06',timezone:'Asia/Kolkata',quality:{state:'stale'}});
    expect(result.entries).toMatchObject({status:'unavailable',value:null,businessDate:'2026-09-07'});
  });

  it('can qualify a post-start baseline while day totals remain unavailable', async () => {
    const cutoff = '2026-09-06T07:00:45.000Z';
    const baselineAt = '2026-09-06T07:00:20.000Z';
    const s = setup(authority(), () => now, limits, [], cutoff);
    const original = s.coverage.getMockImplementation()!;
    s.coverage.mockImplementation(async (range) =>
      range.fromInclusive < baselineAt ? null : original(range));
    s.latestCrossing.mockImplementation(async range=>({range,
      observedAt:'2026-09-06T07:00:30.000Z',entryDelta:3,exitDelta:1,
      methodVersion:'operator-first.exact-crossing.v2'}));
    const approved = { ...approval(s.owner), openingBaseline: { value: 10, asOf: baselineAt } };
    const result = await s.core.currentCrossings(s.owner, targetWithBoundary(), approved);
    expect(result.entries).toMatchObject({ status: 'unavailable', value: null });
    expect(result.mallEstimate).toMatchObject({ status: 'available', value: 12, observedAt: cutoff });
    expect(result.latestEntries).toMatchObject({status:'available',value:3});
    expect(result.latestExits).toMatchObject({status:'available',value:1});
    expect(s.totals).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      fromInclusive: baselineAt, toExclusive: cutoff,
    }));
  });
  it('shows qualified recent movement and its recorded directional zero without a baseline or full-day coverage',async()=>{
    const cutoff='2026-09-06T07:00:45.000Z',recent='2026-09-06T07:00:30.000Z';
    const s=setup(authority(),()=>now,limits,[],cutoff),original=s.coverage.getMockImplementation()!;
    s.coverage.mockImplementation(async range=>range.fromInclusive<recent?null:original(range));
    s.latestCrossing.mockImplementation(async range=>({range,observedAt:recent,entryDelta:0,exitDelta:1,methodVersion:'operator-first.exact-crossing.v2'}));
    const result=await s.core.currentCrossings(s.owner,targetWithBoundary(),null);
    expect(result.latestEntries).toMatchObject({status:'available',value:0,observedAt:recent});
    expect(result.latestExits).toMatchObject({status:'available',value:1,observedAt:recent});
    expect(result.entries.status).toBe('unavailable');expect(result.exits.status).toBe('unavailable');
    expect(result.mallEstimate.status).toBe('unavailable');
    expect(s.coverage).toHaveBeenCalledWith(expect.objectContaining({fromInclusive:recent,toExclusive:cutoff}));
  });
  it('does not expose a latest movement whose candidate-to-cutoff interval crosses an unknown gap',async()=>{
    const cutoff='2026-09-06T07:00:45.000Z',gapEnd='2026-09-06T07:00:20.000Z';
    const s=setup(authority(),()=>now,limits,[],cutoff),original=s.coverage.getMockImplementation()!;
    s.coverage.mockImplementation(async range=>range.fromInclusive<gapEnd?null:original(range));
    s.latestCrossing.mockImplementation(async range=>({range,observedAt:'2026-09-06T07:00:10.000Z',entryDelta:3,exitDelta:1,methodVersion:'operator-first.exact-crossing.v2'}));
    const result=await s.core.currentCrossings(s.owner,targetWithBoundary(),null);
    unavailable(result.latestEntries,'crossing_coverage_missing');unavailable(result.latestExits,'crossing_coverage_missing');
  });
  it.each(['store','query_limit','unsafe_total','missing','delta','time','malformed-time','coverage'])(
    'isolates a failed latest movement (%s) from valid daily totals and inside estimate',async kind=>{
      const s=setup();
      if(kind==='store')s.latestCrossing.mockRejectedValue(new Error('private datastore details'));
      else if(kind==='query_limit'||kind==='unsafe_total')s.latestCrossing.mockRejectedValue({code:kind});
      else if(kind==='missing')s.latestCrossing.mockResolvedValue(null);
      else s.latestCrossing.mockImplementation(async range=>({range,observedAt:kind==='time'?range.toExclusive:kind==='malformed-time'?'invalid-date':'2026-09-06T07:00:30.000Z',entryDelta:kind==='delta'?-1:3,exitDelta:1,methodVersion:'operator-first.exact-crossing.v2'}));
      if(kind==='coverage'){
        const original=s.coverage.getMockImplementation()!;
        s.coverage.mockImplementation(async range=>{if(range.fromInclusive==='2026-09-06T07:00:30.000Z')throw new Error('private coverage failure');return original(range);});
      }
      const result=await s.core.currentCrossings(s.owner,targetWithBoundary(),approval(s.owner));
      expect(result.latestEntries.status).toBe('unavailable');expect(result.latestExits.status).toBe('unavailable');
      expect(result.entries).toMatchObject({status:'available',value:3});expect(result.exits).toMatchObject({status:'available',value:1});
      expect(result.mallEstimate.status).toBe('available');expect(JSON.stringify(result)).not.toContain('private');
    });
  it('keeps latest range tenant and assignment mismatches as trust-boundary failures',async()=>{
    for(const foreign of [{tenantId:'foreign'},{assignments:[{cameraId:'foreign',boundaryId:'door-1'}]}]){
      const s=setup();s.latestCrossing.mockImplementation(async range=>({range:{...range,...foreign},observedAt:'2026-09-06T07:00:30.000Z',entryDelta:3,exitDelta:1,methodVersion:'operator-first.exact-crossing.v2'}));
      await expect(s.core.currentCrossings(s.owner,targetWithBoundary(),null)).rejects.toMatchObject({code:'scope_mismatch'});
    }
  });
  it('preserves latest source authorization failures even when full-day coverage is missing', async () => {
    const s = setup();
    s.coverage.mockResolvedValue(null);
    s.latestCrossing.mockRejectedValue({ code: 'forbidden' });
    await expect(s.core.currentCrossings(s.owner, targetWithBoundary(), null))
      .rejects.toMatchObject({ code: 'forbidden' });
    expect(s.totals).not.toHaveBeenCalled();
  });
  it('rejects stale calibration readings while allowing the applied version', async () => {
    const s = setup();
    Object.assign(s.owner.areas[0], { calibrationVersion: 4, calibrationId: 'geometry-a' });
    unavailable(await s.core.directArea(s.owner, directRequest), 'direct_configuration_mismatch');
    s.direct.mockResolvedValue({
      ...s.reading,
      calibrationVersion: 3,
      calibrationId: 'geometry-a',
    });
    unavailable(await s.core.directArea(s.owner, directRequest), 'direct_configuration_mismatch');
    s.direct.mockResolvedValue({
      ...s.reading,
      calibrationVersion: 4,
      calibrationId: 'geometry-a',
    });
    expect(await s.core.directArea(s.owner, directRequest)).toMatchObject({
      status: 'available',
      value: 87,
    });
    s.owner.areas[0].effectiveFrom = '2026-09-06T07:00:56.000Z';
    unavailable(await s.core.directArea(s.owner, directRequest), 'direct_observation_before_application');
  });

  it('starts a corrected balance mid-day without including pre-correction events again', async () => {
    const s = setup();
    const corrected = approval(s.owner);
    corrected.openingBaseline = { value: 17, asOf: '2026-09-06T07:00:30.000Z' };
    s.latestCrossing.mockImplementation(async (range) => ({
      range,
      observedAt: '2026-09-06T07:00:40.000Z',
      entryDelta: 2,
      exitDelta: 1,
      methodVersion: 'test.v1',
    }));
    s.totals.mockImplementation(async (_access, range) =>
      range.fromInclusive === corrected.openingBaseline!.asOf
        ? { acceptedEvents: 1, entryCrossings: 2, exitCrossings: 1 }
        : { acceptedEvents: 4, entryCrossings: 100, exitCrossings: 20 },
    );
    const result = await s.core.currentCrossings(s.owner, targetWithBoundary(), corrected);
    expect(result.entries).toMatchObject({ status: 'available', value: 100 });
    expect(result.mallEstimate).toMatchObject({ status: 'available', value: 18 });
    expect(s.seal).not.toHaveBeenCalled();
  });

  it('carries a mid-day correction through a partial first day and reuses it after restart', async () => {
    const checkpoints: ReportingDayCheckpoint[] = [];
    const s = setup(authority(), () => now, limits, checkpoints);
    const corrected = approval(s.owner);
    corrected.openingBaseline = { value: 17, asOf: '2026-09-05T12:00:00.000Z' };
    s.latestCrossing.mockImplementation(async (range) => ({
      range,
      observedAt: '2026-09-06T07:00:40.000Z',
      entryDelta: 3,
      exitDelta: 1,
      methodVersion: 'test.v1',
    }));
    const result = await s.core.currentCrossings(s.owner, targetWithBoundary(), corrected);
    expect(result.mallEstimate).toMatchObject({ status: 'available', value: 21 });
    expect(checkpoints).toHaveLength(1);
    expect(checkpoints[0]).toMatchObject({
      previousCheckpointAt: corrected.openingBaseline.asOf,
      openingBalance: 19,
    });
    const restarted = setup(authority(), () => now, limits, checkpoints);
    restarted.latestCrossing.mockImplementation(s.latestCrossing.getMockImplementation()!);
    expect(
      (await restarted.core.currentCrossings(restarted.owner, targetWithBoundary(), corrected))
        .mallEstimate,
    ).toMatchObject({ status: 'available', value: 21 });
    expect(restarted.seal).not.toHaveBeenCalled();
  });

  it('projects 87 as one named direct area observation with its actual time and lineage', async () => {
    const s = setup();
    const fact = await s.core.directArea(s.owner, directRequest);
    expect(fact).toMatchObject({
      status: 'available',
      value: 87,
      metric: 'area_people_count',
      unit: 'people',
      calculation: 'direct_reading',
      scope: { kind: 'named_area', id: 'food-court', label: 'Food Court' },
      observedAt: s.reading.observedAt,
      quality: { state: 'good' },
      source: { perimeterOrBoundaryIds: ['food-court'], exactness: 'direct_observation' },
    });
    expect(s.direct).toHaveBeenCalledWith(directRequest);
    expect(s.totals).not.toHaveBeenCalled();
  });
  it('keeps a real direct zero available', async () => {
    const s = setup();
    s.direct.mockResolvedValue({ ...s.reading, value: 0 });
    expect(await s.core.directArea(s.owner, directRequest)).toMatchObject({
      status: 'available',
      value: 0,
    });
  });
  it.each([
    [1, 'UTC', '07:00', '2026-09-06'],
    [2, 'Asia/Kolkata', '20:00', '2026-09-05'],
  ])(
    'uses policy version %s confirmed mid-day for a fresh direct observation',
    async (version, timezone, start, businessDate) => {
      const owner = authority();
      Object.assign(owner.policy!, {
        version,
        ianaTimezone: timezone,
        businessDayStartsAt: start,
        effectiveFrom: '2026-09-06T12:00:00Z',
      });
      const originalPolicy = { ...owner.policy! };
      const s = setup(owner, () => new Date('2026-09-06T13:00:01Z'));
      s.direct.mockResolvedValue({ ...s.reading, observedAt: '2026-09-06T13:00:00Z' });
      expect(await s.core.directArea(owner, directRequest)).toMatchObject({
        status: 'available',
        value: 87,
        observedAt: '2026-09-06T13:00:00Z',
        businessDate,
        timezone,
        timePolicyVersion: version,
      });
      expect(owner.policy).toEqual(originalPolicy);
      unavailable(
        (await s.core.crossingDay(owner, { ...crossingRequest, businessDate })).entries,
        'business_window_unavailable',
      );
      expect(s.coverage).not.toHaveBeenCalled();
    },
  );
  it('does not apply a newly confirmed policy to a still-fresh observation before effectiveness', async () => {
    const s = setup(authority(), () => new Date('2026-09-06T13:00:01Z'));
    s.owner.policy!.effectiveFrom = '2026-09-06T13:00:00Z';
    s.direct.mockResolvedValue({ ...s.reading, observedAt: '2026-09-06T12:59:59.999Z' });
    expect(await s.core.directArea(s.owner, directRequest)).toMatchObject({ status: 'available', value: 87, timePolicyVersion: null, businessDate: null, timezone: null });
  });
  it('accepts a real zero observed exactly when the mid-day policy becomes effective', async () => {
    const s = setup(authority(), () => new Date('2026-09-06T13:00:01Z'));
    s.owner.policy!.effectiveFrom = '2026-09-06T13:00:00Z';
    s.direct.mockResolvedValue({
      ...s.reading,
      value: 0,
      observedAt: s.owner.policy!.effectiveFrom,
    });
    expect(await s.core.directArea(s.owner, directRequest)).toMatchObject({
      status: 'available',
      value: 0,
      businessDate: '2026-09-06',
      timePolicyVersion: 1,
    });
  });
  it.each([
    ['missing', null, 'direct_reading_missing'],
    ['unscoped', { areaId: '' }, 'direct_reading_scope_missing'],
    ['unknown', { quality: 'unknown' }, 'direct_reading_unknown'],
    ['negative', { value: -1 }, 'direct_reading_invalid'],
    ['coerced string', { value: '87' }, 'direct_reading_invalid'],
    ['future', { observedAt: '2026-09-06T07:02:00Z' }, 'direct_observation_in_future'],
    ['impossible date', { observedAt: '2026-02-30T07:00:00Z' }, 'direct_observation_time_invalid'],
    ['missing lineage', { methodVersion: '' }, 'direct_lineage_missing'],
  ])('makes %s direct data unavailable, never zero', async (_name, change, reason) => {
    const s = setup();
    s.direct.mockResolvedValue(
      change === null ? null : ({ ...s.reading, ...change } as DirectAreaObservation),
    );
    unavailable(await s.core.directArea(s.owner, directRequest), reason as string);
  });
  it.each([0,300])('retains the real direct %s and timestamp with stale quality after stop and a new core read', async value => {
    const at='2026-09-06T07:00:55.000Z';
    for(const ownerStale of [false,true]){
      const s=setup(authority(),()=>new Date('2026-09-06T07:10:00.000Z'));
      s.direct.mockResolvedValue({...s.reading,value,observedAt:at,quality:ownerStale?'stale':'good'});
      expect(OperatorFactSchema.parse(await s.core.directArea(s.owner,directRequest))).toMatchObject({
        status:'available',value,observedAt:at,quality:{state:'stale',reason:'direct_reading_stale'},
        source:{exactness:'direct_observation'},
      });
    }
  });
  it.each(['unknown','incomplete'] as const)('does not rehabilitate %s direct evidence when it becomes old',async quality=>{
    const s=setup();s.direct.mockResolvedValue({...s.reading,quality,observedAt:'2026-09-06T06:59:00Z'});
    unavailable(await s.core.directArea(s.owner,directRequest),`direct_reading_${quality}`);
  });
  it('sanitizes a direct store failure', async () => {
    const s = setup();
    s.direct.mockRejectedValue(new Error('mongodb://private-credential'));
    const fact = await s.core.directArea(s.owner, directRequest);
    unavailable(fact, 'direct_store_unavailable');
    expect(JSON.stringify(fact)).not.toContain('private');
  });
  it('reads exact 3/1 crossings through one explicitly authorized pair set and day range', async () => {
    const s = setup();
    const result = await s.core.crossingDay(s.owner, crossingRequest);
    expect(result.entries).toMatchObject({
      status: 'available',
      value: 3,
      metric: 'entry_crossings',
      unit: 'crossings',
      scope: { kind: 'boundary', id: 'exterior' },
      source: { perimeterOrBoundaryIds: ['door-1', 'door-2'], exactness: 'exact_post_cutover' },
    });
    expect(result.exits).toMatchObject({ status: 'available', value: 1, metric: 'exit_crossings' });
    expect(s.totals).toHaveBeenCalledTimes(1);
    expect(s.totals).toHaveBeenCalledWith(
      { tenantId: target.tenantId, allowedAssignments: s.owner.boundarySets[0].assignments },
      {
        tenantId: target.tenantId,
        assignments: s.owner.boundarySets[0].assignments,
        fromInclusive: '2026-09-05T07:00:00.000Z',
        toExclusive: '2026-09-06T07:00:00.000Z',
      },
    );
    unavailable(result.mallEstimate, 'exterior_configuration_missing');
  });
  it('returns 1245 entries / 1015 exits / 230 estimate, separately from direct 87', async () => {
    const s = setup();
    s.totals.mockResolvedValue({ acceptedEvents: 2000, entryCrossings: 1245, exitCrossings: 1015 });
    const result = await s.core.crossingDay(s.owner, crossingRequest, approval());
    expect([result.entries.value, result.exits.value, result.mallEstimate.value]).toEqual([
      1245, 1015, 230,
    ]);
    expect(result.mallEstimate).toMatchObject({
      calculation: 'entry_exit_balance',
      scope: { kind: 'site', id: 'site-a' },
    });
    expect((await s.core.directArea(s.owner, directRequest)).value).toBe(87);
  });
  it('returns the live Main Door activity separately from saved Asia/Kolkata day totals', async () => {
    const owner = authority();
    owner.policy!.ianaTimezone = 'Asia/Kolkata';
    const clock = () => new Date('2026-09-06T01:29:00.000Z'); // 06:59 at the site
    const s = setup(owner, clock);
    s.totals.mockResolvedValue({
      acceptedEvents: 2000,
      entryCrossings: 1245,
      exitCrossings: 1015,
    });
    s.latestCrossing.mockImplementation(async (range) => ({
      range,
      observedAt: '2026-09-06T01:28:55.000Z',
      entryDelta: 3,
      exitDelta: 1,
      methodVersion: 'operator-first.exact-crossing.v2',
    }));
    const approved = approval(owner);
    const result = await s.core.currentCrossings(owner, targetWithBoundary(), approved);
    expect(result.window).toMatchObject({
      businessDate: '2026-09-05',
      timezone: 'Asia/Kolkata',
      startInclusive: '2026-09-05T01:30:00.000Z',
    });
    expect({
      latestIn: result.latestEntries.value,
      latestOut: result.latestExits.value,
      dayIn: result.entries.value,
      dayOut: result.exits.value,
      estimate: result.mallEstimate.value,
    }).toEqual({ latestIn: 3, latestOut: 1, dayIn: 1245, dayOut: 1015, estimate: 230 });
    expect(result.mallEstimate.value).not.toBe(4);
  });
  it('keeps one approved baseline and changes carried 230 to 232 after another 3 in / 1 out', async () => {
    const owner = authority();
    owner.policy!.ianaTimezone = 'Asia/Kolkata';
    const originalApproval = approval(owner);
    const originalBaseline = { ...originalApproval.openingBaseline! };
    const priorDay = {
      acceptedEvents: 2000,
      entryCrossings: 1245,
      exitCrossings: 1015,
    };
    const justAfter = setup(owner, () => new Date('2026-09-06T01:30:01.000Z'));
    justAfter.totals.mockImplementation(async (_access, range) =>
      range.toExclusive === '2026-09-06T01:30:00.000Z'
        ? priorDay
        : { acceptedEvents: 0, entryCrossings: 0, exitCrossings: 0 },
    );
    justAfter.latestCrossing.mockResolvedValue(null);
    const atStart = await justAfter.core.currentCrossings(
      owner,
      targetWithBoundary(),
      originalApproval,
    );
    expect(atStart.entries).toMatchObject({ status: 'available', value: 0 });
    expect(atStart.exits).toMatchObject({ status: 'available', value: 0 });
    expect(atStart.mallEstimate).toMatchObject({ status: 'available', value: 230 });

    const afterDelta = setup(owner, () => new Date('2026-09-06T01:32:00.000Z'));
    afterDelta.totals.mockImplementation(async (_access, range) =>
      range.toExclusive === '2026-09-06T01:30:00.000Z'
        ? priorDay
        : { acceptedEvents: 1, entryCrossings: 3, exitCrossings: 1 },
    );
    afterDelta.latestCrossing.mockImplementation(async (range) => ({
      range,
      observedAt: '2026-09-06T01:31:30.000Z',
      entryDelta: 3,
      exitDelta: 1,
      methodVersion: 'operator-first.exact-crossing.v2',
    }));
    const result = await afterDelta.core.currentCrossings(
      owner,
      targetWithBoundary(),
      originalApproval,
    );
    expect(result.entries).toMatchObject({ status: 'available', value: 3 });
    expect(result.exits).toMatchObject({ status: 'available', value: 1 });
    expect(result.mallEstimate.value).toBe(232);
    expect(result.window?.startInclusive).toBe('2026-09-06T01:30:00.000Z');
    expect(originalApproval.openingBaseline).toEqual(originalBaseline);
  });
  it('derives 230 at the exact 07:00 boundary in one bounded read without a zero-length range', async () => {
    const owner = authority();
    owner.policy!.ianaTimezone = 'Asia/Kolkata';
    const s = setup(owner, () => new Date('2026-09-06T01:30:00.000Z'));
    s.totals.mockResolvedValue({
      acceptedEvents: 2000,
      entryCrossings: 1245,
      exitCrossings: 1015,
    });
    const result = await s.core.currentCrossings(owner, targetWithBoundary(), approval(owner));
    expect(result.entries).toMatchObject({ status: 'available', value: 0 });
    expect(result.exits).toMatchObject({ status: 'available', value: 0 });
    expect(result.mallEstimate).toMatchObject({ status: 'available', value: 230 });
    expect(s.coverage).toHaveBeenCalledTimes(1);
    expect(s.totals).toHaveBeenCalledTimes(1);
    for (const [, range] of s.totals.mock.calls) {
      expect(range.tenantId).toBe(target.tenantId);
      expect(range.assignments).toEqual(owner.boundarySets[0].assignments);
      expect(Date.parse(range.toExclusive) - Date.parse(range.fromInclusive)).toBeLessThanOrEqual(
        limits.maxCrossingRangeMs,
      );
      expect(range.fromInclusive).not.toBe(range.toExclusive);
    }
  });
  it('advances an older carry horizon through durable reporting-day checkpoints', async () => {
    const owner = authority();
    owner.policy!.ianaTimezone = 'Asia/Kolkata';
    const s = setup(owner, () => new Date('2026-09-07T01:30:00.000Z'));
    const result = await s.core.currentCrossings(owner, targetWithBoundary(), approval(owner));
    expect(result.entries).toMatchObject({ status: 'available', value: 0 });
    expect(result.exits).toMatchObject({ status: 'available', value: 0 });
    expect(result.mallEstimate).toMatchObject({ status: 'available', value: 4 });
    expect(s.durableCheckpoints).toHaveLength(2);
    expect(s.durableCheckpoints.map((checkpoint) => checkpoint.businessDate)).toEqual([
      '2026-09-05',
      '2026-09-06',
    ]);
    expect(s.durableCheckpoints[1]).toMatchObject({
      previousCheckpointAt: '2026-09-06T01:30:00.000Z',
      checkpointAt: '2026-09-07T01:30:00.000Z',
      startingBalance: 2,
      openingBalance: 4,
    });
    expect(s.coverage).toHaveBeenCalledTimes(2);
    expect(s.totals).toHaveBeenCalledTimes(2);
  });
  it('keeps 230 across restart and raw-history expiry, then applies 3 in / 1 out as 232', async () => {
    const owner = authority();
    owner.policy!.ianaTimezone = 'Asia/Kolkata';
    const approved = approval(owner);
    const durable: ReportingDayCheckpoint[] = [];
    const beforeRestart = setup(owner, () => new Date('2026-09-06T01:30:01.000Z'), limits, durable);
    beforeRestart.totals.mockImplementation(async (_access, range) =>
      range.fromInclusive === '2026-09-05T01:30:00.000Z'
        ? { acceptedEvents: 2000, entryCrossings: 1245, exitCrossings: 1015 }
        : { acceptedEvents: 0, entryCrossings: 0, exitCrossings: 0 },
    );
    beforeRestart.latestCrossing.mockResolvedValue(null);
    const rollover = await beforeRestart.core.currentCrossings(
      owner,
      targetWithBoundary(),
      approved,
    );
    expect(rollover.entries).toMatchObject({ status: 'available', value: 0 });
    expect(rollover.exits).toMatchObject({ status: 'available', value: 0 });
    expect(rollover.mallEstimate).toMatchObject({ status: 'available', value: 230 });
    expect(durable).toHaveLength(1);
    expect(durable[0]).toMatchObject({
      tenantId: 'tenant-a',
      siteId: 'site-a',
      businessDate: '2026-09-05',
      ianaTimezone: 'Asia/Kolkata',
      businessDayStartsAt: '07:00',
      startingBalance: 0,
      openingBalance: 230,
      entryCrossings: 1245,
      exitCrossings: 1015,
      checkpointAt: '2026-09-06T01:30:00.000Z',
    });

    const afterRestart = setup(owner, () => new Date('2026-09-06T01:32:00.000Z'), limits, durable);
    afterRestart.totals.mockImplementation(async (_access, range) => {
      if (range.fromInclusive === '2026-09-05T01:30:00.000Z')
        throw Object.assign(new Error('raw history expired'), { code: 'query_limit' });
      return { acceptedEvents: 1, entryCrossings: 3, exitCrossings: 1 };
    });
    afterRestart.latestCrossing.mockImplementation(async (range) => ({
      range,
      observedAt: '2026-09-06T01:31:30.000Z',
      entryDelta: 3,
      exitDelta: 1,
      methodVersion: 'operator-first.exact-crossing.v2',
    }));
    const recovered = await afterRestart.core.currentCrossings(
      owner,
      targetWithBoundary(),
      approved,
    );
    expect(recovered.entries).toMatchObject({ status: 'available', value: 3 });
    expect(recovered.exits).toMatchObject({ status: 'available', value: 1 });
    expect(recovered.mallEstimate).toMatchObject({ status: 'available', value: 232 });
    expect(afterRestart.totals.mock.calls.filter(([, range])=>range.fromInclusive==='2026-09-06T01:30:00.000Z')).toHaveLength(1);
    expect(afterRestart.seal).not.toHaveBeenCalled();

    const nextRollover = setup(owner, () => new Date('2026-09-07T01:30:00.000Z'), limits, durable);
    nextRollover.totals.mockImplementation(async (_access, range) => {
      if (range.fromInclusive === '2026-09-05T01:30:00.000Z')
        throw Object.assign(new Error('raw history expired'), { code: 'query_limit' });
      return { acceptedEvents: 1, entryCrossings: 3, exitCrossings: 1 };
    });
    const nextOpening = await nextRollover.core.currentCrossings(
      owner,
      targetWithBoundary(),
      approved,
    );
    expect(nextOpening.entries).toMatchObject({ status: 'available', value: 0 });
    expect(nextOpening.exits).toMatchObject({ status: 'available', value: 0 });
    expect(nextOpening.mallEstimate).toMatchObject({ status: 'available', value: 232 });
    expect(durable).toHaveLength(2);
    expect(durable[1]).toMatchObject({
      businessDate: '2026-09-06',
      startingBalance: 230,
      openingBalance: 232,
      entryCrossings: 3,
      exitCrossings: 1,
      checkpointAt: '2026-09-07T01:30:00.000Z',
    });

    const secondRestart = setup(owner, () => new Date('2026-09-07T01:30:01.000Z'), limits, durable);
    secondRestart.totals.mockImplementation(async (_access, range) => {
      if (range.fromInclusive !== '2026-09-07T01:30:00.000Z')
        throw Object.assign(new Error('raw history expired'), { code: 'query_limit' });
      return { acceptedEvents: 0, entryCrossings: 0, exitCrossings: 0 };
    });
    secondRestart.latestCrossing.mockResolvedValue(null);
    expect(
      (await secondRestart.core.currentCrossings(owner, targetWithBoundary(), approved))
        .mallEstimate,
    ).toMatchObject({ status: 'available', value: 232 });
    expect(secondRestart.seal).not.toHaveBeenCalled();
  });

  it('never reuses a reporting checkpoint across a tenant or saved timezone policy', async () => {
    const durable: ReportingDayCheckpoint[] = [];
    const india = authority();
    india.policy!.ianaTimezone = 'Asia/Kolkata';
    const indiaRead = setup(india, () => new Date('2026-09-06T01:30:00.000Z'), limits, durable);
    await indiaRead.core.currentCrossings(india, targetWithBoundary(), approval(india));

    const utc = authority();
    const utcRead = setup(utc, () => new Date('2026-09-06T07:00:00.000Z'), limits, durable);
    await utcRead.core.currentCrossings(utc, targetWithBoundary(), approval(utc));

    const tenantB = authority();
    tenantB.tenantId = 'tenant-b';
    tenantB.policy!.tenantId = 'tenant-b';
    tenantB.policy!.ianaTimezone = 'Asia/Kolkata';
    const tenantBRead = setup(tenantB, () => new Date('2026-09-06T01:30:00.000Z'), limits, durable);
    await tenantBRead.core.currentCrossings(
      tenantB,
      { tenantId: 'tenant-b', siteId: 'site-a', boundarySetId: 'exterior' },
      approval(tenantB),
    );

    expect(durable).toHaveLength(3);
    expect(durable.map(({ tenantId, ianaTimezone }) => [tenantId, ianaTimezone])).toEqual([
      ['tenant-a', 'Asia/Kolkata'],
      ['tenant-a', 'UTC'],
      ['tenant-b', 'Asia/Kolkata'],
    ]);
    expect(utcRead.seal).toHaveBeenCalledTimes(1);
    expect(tenantBRead.seal).toHaveBeenCalledTimes(1);
  });

  it('makes a late event that invalidates a sealed reporting day explicit', async () => {
    const owner = authority();
    owner.policy!.ianaTimezone = 'Asia/Kolkata';
    const s = setup(owner, () => new Date('2026-09-06T01:32:00.000Z'));
    s.latestCrossing.mockImplementation(async (range) => ({
      range,
      observedAt: '2026-09-06T01:31:30.000Z',
      entryDelta: 3,
      exitDelta: 1,
      methodVersion: 'operator-first.exact-crossing.v2',
    }));
    s.readLatest.mockRejectedValue(Object.assign(new Error('late event'), { code: 'late_event' }));
    const result = await s.core.currentCrossings(owner, targetWithBoundary(), approval(owner));
    unavailable(result.mallEstimate, 'reporting_day_checkpoint_late_event');
    expect(result.entries).toMatchObject({ status: 'available', value: 3 });
    expect(result.exits).toMatchObject({ status: 'available', value: 1 });
  });
  it('keeps valid current-day totals visible when carry-forward coverage is missing', async () => {
    const owner = authority();
    owner.policy!.ianaTimezone = 'Asia/Kolkata';
    const s = setup(owner, () => new Date('2026-09-06T01:32:00.000Z'));
    const coverage = s.coverage.getMockImplementation()!;
    s.coverage.mockImplementation(async (range) =>
      range.fromInclusive === '2026-09-05T01:30:00.000Z' ? null : coverage(range),
    );
    s.totals.mockResolvedValue({ acceptedEvents: 1, entryCrossings: 3, exitCrossings: 1 });
    s.latestCrossing.mockImplementation(async (range) => ({
      range,
      observedAt: '2026-09-06T01:31:30.000Z',
      entryDelta: 3,
      exitDelta: 1,
      methodVersion: 'operator-first.exact-crossing.v2',
    }));
    const result = await s.core.currentCrossings(owner, targetWithBoundary(), approval(owner));
    expect(result.entries).toMatchObject({ status: 'available', value: 3 });
    expect(result.exits).toMatchObject({ status: 'available', value: 1 });
    unavailable(result.mallEstimate, 'crossing_coverage_missing');
  });
  it('uses the original baseline for a later completed report day', async () => {
    const owner = authority();
    owner.policy!.ianaTimezone = 'Asia/Kolkata';
    const s = setup(owner, () => new Date('2026-09-07T02:00:00.000Z'));
    s.totals.mockImplementation(async (_access, range) =>
      range.fromInclusive === '2026-09-05T01:30:00.000Z'
        ? { acceptedEvents: 2000, entryCrossings: 1245, exitCrossings: 1015 }
        : { acceptedEvents: 1, entryCrossings: 3, exitCrossings: 1 },
    );
    const result = await s.core.crossingDay(
      owner,
      { ...crossingRequest, businessDate: '2026-09-06' },
      approval(owner),
    );
    expect(result.entries).toMatchObject({ status: 'available', value: 3 });
    expect(result.exits).toMatchObject({ status: 'available', value: 1 });
    expect(result.mallEstimate).toMatchObject({ status: 'available', value: 232 });
  });
  it('does not invent latest activity when a covered business day contains a real zero total', async () => {
    const s = setup(authority(), () => new Date('2026-09-06T07:01:00.000Z'));
    s.totals.mockResolvedValue({ acceptedEvents: 0, entryCrossings: 0, exitCrossings: 0 });
    s.latestCrossing.mockResolvedValue(null);
    const result = await s.core.currentCrossings(s.owner, targetWithBoundary(), null);
    expect(result.entries).toMatchObject({ status: 'available', value: 0 });
    expect(result.exits).toMatchObject({ status: 'available', value: 0 });
    unavailable(result.latestEntries, 'latest_crossing_missing');
    unavailable(result.latestExits, 'latest_crossing_missing');
  });
  it('carries the explicit opening baseline, so a further 3/1 produces 230 from 228', async () => {
    const s = setup();
    const approved = approval();
    approved.openingBaseline!.value = 228;
    expect((await s.core.crossingDay(s.owner, crossingRequest, approved)).mallEstimate.value).toBe(
      230,
    );
  });
  it('returns real exact zero only with complete window evidence', async () => {
    const s = setup();
    s.totals.mockResolvedValue({ acceptedEvents: 0, entryCrossings: 0, exitCrossings: 0 });
    const result = await s.core.crossingDay(s.owner, crossingRequest, approval());
    for (const fact of [result.entries, result.exits, result.mallEstimate])
      expect(fact).toMatchObject({ status: 'available', value: 0 });
  });
  it.each([
    ['completeExteriorCoverage', false, 'exterior_coverage_unconfirmed'],
    ['nonOverlapping', false, 'exterior_overlap_unconfirmed'],
    ['openingBaseline', null, 'opening_baseline_missing'],
  ])('requires %s for an estimate without hiding valid crossings', async (key, value, reason) => {
    const s = setup();
    const approved = { ...approval(), [key]: value };
    const result = await s.core.crossingDay(s.owner, crossingRequest, approved);
    unavailable(result.mallEstimate, reason as string);
    expect(result.entries.value).toBe(3);
  });
  it.each([
    [0, 1, 'negative_balance_requires_reconciliation'],
    [Number.MAX_SAFE_INTEGER, 0, 'balance_out_of_range'],
  ])('refuses invalid balance arithmetic (%s/%s)', async (entries, exits, reason) => {
    const s = setup();
    s.totals.mockResolvedValue({
      acceptedEvents: 1,
      entryCrossings: entries,
      exitCrossings: exits,
    });
    const approved = approval();
    approved.openingBaseline!.value = entries === Number.MAX_SAFE_INTEGER ? 1 : 0;
    unavailable(
      (await s.core.crossingDay(s.owner, crossingRequest, approved)).mallEstimate,
      reason,
    );
  });
  it('keeps direct observations available without a reporting policy', async () => {
    const s = setup();
    s.owner.policy = null;
    const direct = await s.core.directArea(s.owner, directRequest);
    expect(direct).toMatchObject({
      status: 'available',
      value: 87,
      observedAt: '2026-09-06T07:00:55.000Z',
      businessDate: null,
      timezone: null,
      timePolicyVersion: null,
    });
    unavailable(
      (await s.core.crossingDay(s.owner, crossingRequest)).entries,
      'site_time_policy_missing',
    );
    expect(s.direct).toHaveBeenCalledTimes(1);
    expect(s.coverage).not.toHaveBeenCalled();
  });
  it.each(['tenantId', 'siteId'] as const)(
    'refuses unauthorized %s before any store read',
    async (key) => {
      const s = setup();
      await expect(
        s.core.directArea(s.owner, { ...directRequest, [key]: 'other' }),
      ).rejects.toMatchObject({ code: 'forbidden' });
      await expect(
        s.core.crossingDay(s.owner, { ...crossingRequest, [key]: 'other' }),
      ).rejects.toMatchObject({ code: 'forbidden' });
      expect(s.direct).not.toHaveBeenCalled();
      expect(s.coverage).not.toHaveBeenCalled();
    },
  );
  it('denies unknown direct areas and boundary sets, never falling back to all records', async () => {
    const s = setup();
    await expect(
      s.core.directArea(s.owner, { ...directRequest, cameraId: 'camera-2' }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      s.core.crossingDay(s.owner, { ...crossingRequest, boundarySetId: 'internal-passage' }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect(s.totals).not.toHaveBeenCalled();
  });
  it.each(['duplicate pair', 'same boundary different camera', 'duplicate area', 'duplicate set'])(
    'refuses %s authority',
    async (kind) => {
      const s = setup();
      const set = s.owner.boundarySets[0];
      if (kind === 'duplicate pair') set.assignments.push({ ...set.assignments[0] });
      if (kind === 'same boundary different camera')
        set.assignments.push({ cameraId: 'camera-3', boundaryId: 'door-1' });
      if (kind === 'duplicate area')
        s.owner.areas.push({ ...s.owner.areas[0], cameraId: 'camera-2' });
      if (kind === 'duplicate set') s.owner.boundarySets.push({ ...set });
      await expect(s.core.crossingDay(s.owner, crossingRequest)).rejects.toBeInstanceOf(
        FactQueryError,
      );
      expect(s.coverage).not.toHaveBeenCalled();
    },
  );
  it('refuses a policy for another site', async () => {
    const s = setup();
    s.owner.policy!.siteId = 'other';
    await expect(s.core.crossingDay(s.owner, crossingRequest)).rejects.toMatchObject({
      code: 'scope_mismatch',
    });
  });
  it.each([
    'tenantId',
    'siteId',
    'timePolicyVersion',
    'boundarySetId',
    'assignments',
    'openingBaseline',
  ])('refuses mismatched approval %s', async (key) => {
    const s = setup();
    const approved = approval();
    const changes: Record<string, unknown> = {
      tenantId: 'other',
      siteId: 'other',
      timePolicyVersion: 2,
      boundarySetId: 'other',
      assignments: [{ cameraId: 'camera-2', boundaryId: 'door-1' }],
      openingBaseline: { value: 0, asOf: '2026-09-07T00:00:00Z' },
    };
    await expect(
      s.core.crossingDay(s.owner, crossingRequest, { ...approved, [key]: changes[key] }),
    ).rejects.toMatchObject({ code: 'scope_mismatch' });
    expect(s.totals).not.toHaveBeenCalled();
  });
  it('does not accept an unscoped or foreign direct response', async () => {
    const s = setup();
    s.direct.mockResolvedValue({ ...s.reading, tenantId: 'other' });
    await expect(s.core.directArea(s.owner, directRequest)).rejects.toMatchObject({
      code: 'scope_mismatch',
    });
  });
  it('refuses the camera/boundary Cartesian-product authorization trap', async () => {
    const s = setup();
    await evidenceOverride(s, (e) => ({
      ...e,
      range: {
        ...e.range,
        assignments: [
          { cameraId: 'camera-1', boundaryId: 'door-2' },
          { cameraId: 'camera-2', boundaryId: 'door-1' },
        ],
      },
    }));
    await expect(s.core.crossingDay(s.owner, crossingRequest)).rejects.toMatchObject({
      code: 'scope_mismatch',
    });
    expect(s.totals).not.toHaveBeenCalled();
  });
  it.each(['site', 'policy', 'range', 'tenant'])('refuses mismatched coverage %s', async (kind) => {
    const s = setup();
    await evidenceOverride(s, (e) =>
      kind === 'site'
        ? { ...e, siteId: 'other' }
        : kind === 'policy'
          ? { ...e, timePolicyVersion: 2 }
          : {
              ...e,
              range: {
                ...e.range,
                ...(kind === 'range'
                  ? { fromInclusive: '2026-09-05T00:00:00Z' }
                  : { tenantId: 'other' }),
              },
            },
    );
    await expect(s.core.crossingDay(s.owner, crossingRequest)).rejects.toMatchObject({
      code: 'scope_mismatch',
    });
    expect(s.totals).not.toHaveBeenCalled();
  });
  it.each(['missing', 'stale', 'partial', 'future'])(
    'makes %s crossing coverage unavailable before summing',
    async (kind) => {
      const s = setup();
      if (kind === 'missing') s.coverage.mockResolvedValue(null);
      else
        await evidenceOverride(s, (e) =>
          kind === 'stale'
            ? { ...e, quality: 'stale' }
            : kind === 'partial'
              ? { ...e, observedAt: e.range.fromInclusive, completeThrough: e.range.fromInclusive }
              : { ...e, completeThrough: '2027-01-01T00:00:00Z' },
        );
      const result = await s.core.crossingDay(s.owner, crossingRequest);
      expect(result.entries).toMatchObject({ status: 'unavailable', value: null });
      expect(s.totals).not.toHaveBeenCalled();
    },
  );
  it.each([
    ['query_limit', 'crossing_aggregate_limit'],
    ['unsafe_total', 'crossing_total_out_of_range'],
    ['persistence_unavailable', 'crossing_store_unavailable'],
  ])('keeps %s a safe unavailable result', async (code, reason) => {
    const s = setup();
    s.totals.mockRejectedValue(Object.assign(new Error('private Mongo failure'), { code }));
    unavailable((await s.core.crossingDay(s.owner, crossingRequest)).entries, reason);
  });
  it('propagates ledger authorization refusal', async () => {
    const s = setup();
    s.totals.mockRejectedValue({ code: 'forbidden' });
    await expect(s.core.crossingDay(s.owner, crossingRequest)).rejects.toMatchObject({
      code: 'forbidden',
    });
  });
  it('rejects an unsafe aggregate returned by a broken reader', async () => {
    const s = setup();
    s.totals.mockResolvedValue({
      acceptedEvents: 2,
      entryCrossings: Number.MAX_SAFE_INTEGER + 1,
      exitCrossings: 0,
    });
    unavailable(
      (await s.core.crossingDay(s.owner, crossingRequest)).entries,
      'crossing_totals_invalid',
    );
  });
  it.each([
    ['UTC', '2026-09-05T07:00:00.000Z'],
    ['Asia/Kolkata', '2026-09-05T01:30:00.000Z'],
  ])('uses the approved %s day boundary', async (timezone, expected) => {
    const owner = authority();
    owner.policy!.ianaTimezone = timezone;
    const s = setup(owner);
    const result = await s.core.crossingDay(owner, crossingRequest);
    expect(result.window?.startInclusive).toBe(expected);
    expect(result.entries.timezone).toBe(timezone);
  });
  it.each([
    ['2026-03-08', 23, '2026-03-08T05:00:00.000Z', '2026-03-09T04:00:00.000Z'],
    ['2026-11-01', 25, '2026-11-01T04:00:00.000Z', '2026-11-02T05:00:00.000Z'],
  ])('retains the real DST length for %s (%s hours)', async (businessDate, hours, start, end) => {
    const owner = authority();
    owner.policy!.ianaTimezone = 'America/New_York';
    owner.policy!.businessDayStartsAt = '00:00';
    const s = setup(owner, () => new Date('2026-12-01T00:00:00Z'));
    s.totals.mockImplementation(async (_access, range) => {
      if (
        Date.parse(range.toExclusive) - Date.parse(range.fromInclusive) >
        limits.maxCrossingRangeMs
      )
        throw Object.assign(new Error('query too large'), { code: 'query_limit' });
      return { acceptedEvents: 0, entryCrossings: 0, exitCrossings: 0 };
    });
    const result = await s.core.crossingDay(owner, { ...crossingRequest, businessDate });
    expect(result.window).toMatchObject({ startInclusive: start, endExclusive: end });
    expect((Date.parse(end) - Date.parse(start)) / 3_600_000).toBe(hours);
    expect(result.entries).toMatchObject({ status: 'available', value: 0 });
    expect(s.totals).toHaveBeenCalledTimes(Math.ceil(hours / 24));
    for (const [, range] of s.totals.mock.calls)
      expect(Date.parse(range.toExclusive) - Date.parse(range.fromInclusive)).toBeLessThanOrEqual(
        limits.maxCrossingRangeMs,
      );
  });
  it.each([
    ['2026-03-08', '02:30'],
    ['2026-11-01', '01:30'],
  ])('refuses nonexistent/ambiguous local boundary on %s', async (businessDate, time) => {
    const owner = authority();
    owner.policy!.ianaTimezone = 'America/New_York';
    owner.policy!.businessDayStartsAt = time;
    const s = setup(owner, () => new Date('2026-12-01T00:00:00Z'));
    unavailable(
      (await s.core.crossingDay(owner, { ...crossingRequest, businessDate })).entries,
      'business_window_unavailable',
    );
    expect(s.coverage).not.toHaveBeenCalled();
  });
  it('does not apply a policy to a day before its effective boundary', async () => {
    const s = setup();
    s.owner.policy!.effectiveFrom = '2026-09-05T08:00:00Z';
    unavailable(
      (await s.core.crossingDay(s.owner, crossingRequest)).entries,
      'business_window_unavailable',
    );
  });
  it('bounds authority input and rejects malformed identity without a store call', async () => {
    const s = setup();
    s.owner.boundarySets[0].assignments = Array.from({ length: 11 }, (_, n) => ({
      cameraId: `c${n}`,
      boundaryId: `b${n}`,
    }));
    await expect(s.core.crossingDay(s.owner, crossingRequest)).rejects.toMatchObject({
      code: 'invalid_input',
    });
    const clean = setup();
    clean.owner.areas[0].areaId = '\ud800';
    await expect(clean.core.directArea(clean.owner, directRequest)).rejects.toMatchObject({
      code: 'invalid_input',
    });
  });
  it('snapshots the approved assignment and baseline before asynchronous reads', async () => {
    const s = setup();
    const approved = approval();
    const original = s.coverage.getMockImplementation()!;
    s.coverage.mockImplementation(async (range) => {
      approved.openingBaseline!.value = 999;
      s.owner.boundarySets[0].assignments[0].cameraId = 'wrong';
      return original(range);
    });
    expect((await s.core.crossingDay(s.owner, crossingRequest, approved)).mallEstimate.value).toBe(
      2,
    );
    expect(s.totals.mock.calls[0][1].assignments[0].cameraId).toBe('camera-1');
  });
});
