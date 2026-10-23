import { compareNumberAsc, compareNumberDesc, compareText, stableSort } from '../utils/sort';

const HOUR_MS = 60 * 60 * 1000;

export type ReportMetricWindow = {
  from: number;
  to: number;
};

export type ReportOperatorFactValue = {
  status: 'available' | 'unavailable';
  value: number | null;
  reason?: string;
  observedAt: string | null;
  businessDate?: string;
  timezone?: string;
  timePolicyVersion?: number;
};

export type ReportOperatorFacts = {
  status: 'available' | 'unavailable';
  reason?: string;
  siteId?: string;
  siteLabel?: string;
  reportingTime?: {
    ianaTimezone: string;
    businessDayStartsAt: string;
    businessDate: string;
    startInclusive?: string;
    endExclusive?: string;
    timePolicyVersion?: number;
  };
  areas: Array<{ id: string; label: string; currentPeople: ReportOperatorFactValue }>;
  boundaries: Array<{
    id: string;
    label: string;
    latestEntries: ReportOperatorFactValue;
    latestExits: ReportOperatorFactValue;
    dayEntries: ReportOperatorFactValue;
    dayExits: ReportOperatorFactValue;
    mallEstimate: ReportOperatorFactValue;
  }>;
};

const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;
const utcInstant = (value: unknown): value is string =>
  text(value) && Number.isFinite(Date.parse(value));
const countValue = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const ianaTimezone = (value: unknown): value is string => {
  if (!text(value) || /^[+-]/.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value }).format(0);
    return true;
  } catch {
    return false;
  }
};

type OperatorScopeKind = 'mall' | 'site' | 'floor' | 'named_area' | 'boundary';

function reportFact(
  value: unknown,
  metric: 'area_people_count' | 'entry_crossings' | 'exit_crossings' | 'mall_occupancy_estimate',
  expectedTenantId: string,
  expectedScopeKinds: ReadonlyArray<OperatorScopeKind>,
): ReportOperatorFactValue | null {
  const expectedUnit = metric.endsWith('_crossings') ? 'crossings' : 'people';
  const expectedCalculation =
    metric === 'mall_occupancy_estimate' ? 'entry_exit_balance' : 'direct_reading';
  const scope = record(value) ? value.scope : null;
  const quality = record(value) ? value.quality : null;
  const source = record(value) ? value.source : null;
  if (
    !record(value) ||
    value.responseVersion !== 'operator.fact.v1' ||
    value.contractVersion !== 2 ||
    value.tenantId !== expectedTenantId ||
    value.metric !== metric ||
    value.unit !== expectedUnit ||
    value.calculation !== expectedCalculation ||
    !record(scope) ||
    !expectedScopeKinds.includes(scope.kind as OperatorScopeKind) ||
    !text(scope.id) ||
    !text(scope.label) ||
    !record(quality) ||
    !['good', 'stale', 'incomplete', 'unknown'].includes(String(quality.state))
  ) {
    return null;
  }
  if (
    value.status === 'available' &&
    countValue(value.value) &&
    utcInstant(value.observedAt) &&
    ((metric === 'area_people_count' &&
      value.businessDate === null &&
      value.timezone === null &&
      value.timePolicyVersion === null) ||
      (text(value.businessDate) &&
        ianaTimezone(value.timezone) &&
        Number.isSafeInteger(value.timePolicyVersion) &&
        Number(value.timePolicyVersion) >= 1)) &&
    quality.state !== 'unknown' &&
    record(source) &&
    Array.isArray(source.perimeterOrBoundaryIds) &&
    source.perimeterOrBoundaryIds.length > 0 &&
    source.perimeterOrBoundaryIds.every(text) &&
    text(source.methodVersion) &&
    ['direct_observation', 'exact_post_cutover', 'sampled_legacy'].includes(
      String(source.exactness),
    )
  ) {
    return {
      status: 'available',
      value: value.value,
      observedAt: value.observedAt,
      businessDate: text(value.businessDate) ? value.businessDate : undefined,
      timezone: text(value.timezone) ? value.timezone : undefined,
      timePolicyVersion:
        value.timePolicyVersion === null ? undefined : Number(value.timePolicyVersion),
    };
  }
  if (
    value.status === 'unavailable' &&
    value.value === null &&
    text(value.reason) &&
    quality.state !== 'good' &&
    (source === null || record(source)) &&
    (value.observedAt === null || utcInstant(value.observedAt)) &&
    (value.timezone === null || ianaTimezone(value.timezone))
  ) {
    return {
      status: 'unavailable',
      value: null,
      reason: value.reason,
      observedAt: text(value.observedAt) ? value.observedAt : null,
    };
  }
  return null;
}

/**
 * Accepts only the Analytics owner's versioned site-fact answer. A missing or malformed answer
 * becomes one explicit unavailable block, never a zero or a fallback to the Reports database.
 */
export function normalizeReportOperatorFacts(
  input: unknown,
  expected: { tenantId: string; siteId: string },
): ReportOperatorFacts {
  const raw = record(input) && record(input.data) ? input.data : input;
  const unavailable = (reason: string): ReportOperatorFacts => ({
    status: 'unavailable',
    reason,
    areas: [],
    boundaries: [],
  });
  if (
    !record(raw) ||
    raw.responseVersion !== 'operator.site-facts.v1' ||
    raw.tenantId !== expected.tenantId ||
    !text(raw.siteId) ||
    raw.siteId !== expected.siteId ||
    !text(raw.siteLabel) ||
    !Array.isArray(raw.areas) ||
    !Array.isArray(raw.boundaries)
  ) {
    return unavailable('analytics_owner_facts_unavailable');
  }

  const areas: ReportOperatorFacts['areas'] = [];
  for (const candidate of raw.areas) {
    if (!record(candidate) || !record(candidate.scope))
      return unavailable('analytics_owner_facts_invalid');
    const currentPeople = reportFact(candidate, 'area_people_count', expected.tenantId, [
      'named_area',
    ]);
    if (!currentPeople || !text(candidate.scope.id) || !text(candidate.scope.label)) {
      return unavailable('analytics_owner_facts_invalid');
    }
    areas.push({ id: candidate.scope.id, label: candidate.scope.label, currentPeople });
  }

  const boundaries: ReportOperatorFacts['boundaries'] = [];
  for (const candidate of raw.boundaries) {
    if (
      !record(candidate) ||
      !text(candidate.boundarySetId) ||
      !text(candidate.label) ||
      !record(candidate.latestActivity) ||
      !record(candidate.businessDayTotals)
    ) {
      return unavailable('analytics_owner_facts_invalid');
    }
    const latestEntries = reportFact(
      candidate.latestActivity.entries,
      'entry_crossings',
      expected.tenantId,
      ['boundary'],
    );
    const latestExits = reportFact(
      candidate.latestActivity.exits,
      'exit_crossings',
      expected.tenantId,
      ['boundary'],
    );
    const dayEntries = reportFact(
      candidate.businessDayTotals.entries,
      'entry_crossings',
      expected.tenantId,
      ['boundary'],
    );
    const dayExits = reportFact(
      candidate.businessDayTotals.exits,
      'exit_crossings',
      expected.tenantId,
      ['boundary'],
    );
    const mallEstimate = reportFact(
      candidate.mallOccupancyEstimate,
      'mall_occupancy_estimate',
      expected.tenantId,
      ['mall', 'site', 'floor', 'named_area'],
    );
    const factScopes = [
      candidate.latestActivity.entries,
      candidate.latestActivity.exits,
      candidate.businessDayTotals.entries,
      candidate.businessDayTotals.exits,
    ].map((fact) => (record(fact) && record(fact.scope) ? fact.scope : null));
    const estimateScope =
      record(candidate.mallOccupancyEstimate) && record(candidate.mallOccupancyEstimate.scope)
        ? candidate.mallOccupancyEstimate.scope
        : null;
    if (
      !latestEntries ||
      !latestExits ||
      !dayEntries ||
      !dayExits ||
      !mallEstimate ||
      factScopes.some((scope) => !scope || scope.id !== candidate.boundarySetId) ||
      !estimateScope ||
      (estimateScope.kind === 'site' && estimateScope.id !== raw.siteId)
    ) {
      return unavailable('analytics_owner_facts_invalid');
    }
    boundaries.push({
      id: candidate.boundarySetId,
      label: candidate.label,
      latestEntries,
      latestExits,
      dayEntries,
      dayExits,
      mallEstimate,
    });
  }

  let reportingTime: ReportOperatorFacts['reportingTime'];
  if (!record(raw.reportingTime)) {
    return unavailable('analytics_owner_facts_invalid');
  }
  if (raw.reportingTime.status === 'available') {
    const window = raw.reportingTime.window;
    const businessDayStartsAt = raw.reportingTime.businessDayStartsAt;
    if (
      !ianaTimezone(raw.reportingTime.ianaTimezone) ||
      !text(businessDayStartsAt) ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(businessDayStartsAt) ||
      !record(window) ||
      !text(window.businessDate) ||
      !utcInstant(window.startInclusive) ||
      !utcInstant(window.endExclusive) ||
      window.timezone !== raw.reportingTime.ianaTimezone ||
      !Number.isSafeInteger(window.timePolicyVersion) ||
      Number(window.timePolicyVersion) < 1
    ) {
      return unavailable('analytics_owner_facts_invalid');
    }
    reportingTime = {
      ianaTimezone: raw.reportingTime.ianaTimezone,
      businessDayStartsAt,
      businessDate: window.businessDate,
      startInclusive: window.startInclusive,
      endExclusive: window.endExclusive,
      timePolicyVersion: Number(window.timePolicyVersion),
    };
  } else if (
    raw.reportingTime.status !== 'unavailable' ||
    raw.reportingTime.ianaTimezone !== null ||
    raw.reportingTime.businessDayStartsAt !== null ||
    raw.reportingTime.window !== null ||
    !text(raw.reportingTime.reason)
  ) {
    return unavailable('analytics_owner_facts_invalid');
  }

  if (reportingTime) {
    const facts = [
      ...areas
        .map((area) => area.currentPeople)
        .filter((fact) => fact.timePolicyVersion !== undefined),
      ...boundaries.flatMap((boundary) => [
        boundary.latestEntries,
        boundary.latestExits,
        boundary.dayEntries,
        boundary.dayExits,
        boundary.mallEstimate,
      ]),
    ];
    if (
      facts.some(
        (fact) =>
          fact.status === 'available' &&
          (fact.businessDate !== reportingTime.businessDate ||
            fact.timezone !== reportingTime.ianaTimezone ||
            fact.timePolicyVersion !== reportingTime.timePolicyVersion),
      )
    ) {
      return unavailable('analytics_owner_facts_invalid');
    }
  }

  return {
    status: 'available',
    siteId: raw.siteId,
    siteLabel: raw.siteLabel,
    reportingTime,
    areas,
    boundaries,
  };
}

/**
 * Owner facts are a current, separately labelled snapshot. A rolling report generated during the
 * attested reporting day may include that snapshot even when its trend window started earlier.
 * Historical reports still cannot borrow today's values. The exact full reporting-day window is
 * also accepted for explicit day exports.
 */
export function operatorFactsForReportWindow(
  facts: ReportOperatorFacts,
  requested: { from: string; to: string },
): ReportOperatorFacts {
  if (facts.status !== 'available') return facts;
  const reportingTime = facts.reportingTime;
  const requestedFrom = Date.parse(requested.from);
  const requestedTo = Date.parse(requested.to);
  if (
    reportingTime &&
    utcInstant(reportingTime.startInclusive) &&
    utcInstant(reportingTime.endExclusive)
  ) {
    const reportingFrom = Date.parse(reportingTime.startInclusive);
    const reportingTo = Date.parse(reportingTime.endExclusive);
    const validRequest =
      Number.isFinite(requestedFrom) && Number.isFinite(requestedTo) && requestedFrom < requestedTo;
    const exactReportingDay = requestedFrom === reportingFrom && requestedTo === reportingTo;
    const generatedDuringReportingDay = requestedTo > reportingFrom && requestedTo < reportingTo;
    if (validRequest && (exactReportingDay || generatedDuringReportingDay)) return facts;
  }

  return {
    status: 'unavailable',
    reason: 'analytics_owner_facts_report_window_mismatch',
    siteId: facts.siteId,
    siteLabel: facts.siteLabel,
    reportingTime,
    areas: [],
    boundaries: [],
  };
}

export type ReportMetricScope = {
  cameraIds?: Iterable<string>;
  floorIds?: Iterable<string>;
  agentIds?: Iterable<string>;
  perimeterIds?: Iterable<string>;
  footfallPerimeterIds?: Iterable<string>;
};

export type FloorNameLookup = ReadonlyMap<string, string> | Record<string, string>;

export type OccupancyMetricEvent = {
  ts: number;
  cameraId: string;
  floorId?: string;
  zoneName?: string;
  peopleCount?: number | null;
};

export type ReportMetricItem = {
  id: string;
  slug: string;
  label?: string;
  cameraId?: string;
  agentId?: string;
  type?: string;
  category?: string;
  is_passage?: boolean;
  is_stall_entry?: boolean;
  is_mall_entry?: boolean;
  totalIn?: number | null;
  totalOut?: number | null;
  latestCount?: number | null;
};

export type ReportMetricEvent = {
  ts: number;
  perimeterId: string;
  cameraId?: string;
  agentId?: string;
  type?: string;
  count?: number | null;
  countIn?: number | null;
  countOut?: number | null;
};

export type ReportHourBucket = {
  bucketStart: number;
  bucketStartIso: string;
  label: string;
  count: number;
  sampleCount: number;
};

export type ReportSegmentKey = 'morning' | 'afternoon' | 'evening';

export type ReportSegmentMetric = {
  key: ReportSegmentKey;
  avgOccupancy?: number;
  previousAvgOccupancy?: number;
  trendPct?: number;
  hourCount: number;
};

export type ReportFloorPerformance = {
  floorId: string;
  floor: string;
  totalCount?: number;
  avgOccupancy?: number;
  peakCount?: number;
  peakPeriod?: string;
  segments: {
    morning?: number;
    afternoon?: number;
    evening?: number;
  };
  topZone?: string;
  lowZone?: string;
  sampleHours: number;
};

export type WindowScopedOccupancyMetrics = {
  totalOccupancy?: number;
  latestOccupancy?: number;
  peakOccupancy?: number;
  peakTime?: string;
  peakBucketStartIso?: string;
  hourly: ReportHourBucket[];
  occupancyCurve: ReportHourBucket[];
  segments: ReportSegmentMetric[];
  floorPerformance: ReportFloorPerformance[];
  sampleHours: number;
};

export type ReportFootfallEntry = {
  perimeterId: string;
  location: string;
  cameraId?: string;
  totalIn: number;
  totalOut: number;
  netTally: number;
  totalFlow: number;
  busiestHour?: string;
  busiestBucketStartIso?: string;
  sampleCount: number;
  category?: string;
};

export type ReportPerimeterMetric = {
  perimeterId: string;
  zone: string;
  cameraId?: string;
  avgOccupancy: number;
  maxOccupancy: number;
  windowFlow: number;
  utilizationPct?: number;
  sampleCount: number;
};

export type ReportHotColdZone = {
  perimeterId: string;
  name: string;
  flow: number;
  peakPeriod?: string;
  peakBucketStartIso?: string;
  sampleCount: number;
  basis: 'window_flow';
};

export type ReportConversionEntry = {
  storeId: string;
  storeName: string;
  captureRate: number;
  fromPassage: string;
  fromPassageId: string;
  storeEntries: number;
  passageTraffic: number;
  matchBasis: 'camera' | 'agent';
};

export type ReportLeaderboards = {
  byVolume?: Array<{ name: string; entries: number }>;
  byDensity?: Array<{ name: string; count: number }>;
  byDwellTime?: Array<{ name: string; minutes: number }>;
};

export type WindowScopedAnalyticsMetrics = {
  footfall: {
    totalIn?: number;
    totalOut?: number;
    netTally?: number;
    peakHour?: string;
    peakBucketStartIso?: string;
    entries: ReportFootfallEntry[];
  };
  perimeters: ReportPerimeterMetric[];
  hourlyFootfall: ReportHourBucket[];
  hotColdZones?: {
    hot: ReportHotColdZone[];
    cold: ReportHotColdZone[];
  };
  conversionFunnel?: ReportConversionEntry[];
  leaderboards?: ReportLeaderboards;
  avgCaptureRate?: number;
  topConversionStore?: {
    name: string;
    rate: number;
    passage: string;
  };
};

type NormalizedScope = {
  cameraIds?: Set<string>;
  floorIds?: Set<string>;
  agentIds?: Set<string>;
  perimeterIds?: Set<string>;
  footfallPerimeterIds?: Set<string>;
};

type ScopeRecord = {
  cameraId?: string;
  floorId?: string;
  agentId?: string;
  id?: string;
  perimeterId?: string;
};

type BucketStat = {
  sum: number;
  sampleCount: number;
};

type HourSeriesRow = ReportHourBucket & {
  floorTotals: Map<string, number>;
};

type FootfallAggregate = {
  byHour: Map<number, BucketStat>;
  byHourFlow: Map<number, BucketStat>;
  totalIn: number;
  totalOut: number;
  sampleCount: number;
};

const SEGMENT_KEYS: ReportSegmentKey[] = ['morning', 'afternoon', 'evening'];

export type BuildWindowScopedOccupancyMetricsInput = {
  window: ReportMetricWindow;
  events: ReadonlyArray<OccupancyMetricEvent>;
  previousWindow?: ReportMetricWindow;
  previousEvents?: ReadonlyArray<OccupancyMetricEvent>;
  scope?: ReportMetricScope;
  floorNamesById?: FloorNameLookup;
};

export type BuildWindowScopedAnalyticsMetricsInput = {
  window: ReportMetricWindow;
  footfallItems: ReadonlyArray<ReportMetricItem>;
  footfallEvents: ReadonlyArray<ReportMetricEvent>;
  perimeterItems: ReadonlyArray<ReportMetricItem>;
  perimeterEvents: ReadonlyArray<ReportMetricEvent>;
  scope?: ReportMetricScope;
};

export function normalizeReportMetricWindow(window: ReportMetricWindow): ReportMetricWindow {
  const from = toFiniteNumber(window.from);
  const to = toFiniteNumber(window.to);
  if (from === undefined || to === undefined || to <= from) {
    throw new Error('report metric window must have a finite from and a strictly greater to');
  }
  return { from, to };
}

export function buildWindowScopedOccupancyMetrics(
  input: BuildWindowScopedOccupancyMetricsInput,
): WindowScopedOccupancyMetrics {
  const window = normalizeReportMetricWindow(input.window);
  const scope = normalizeScope(input.scope);
  const current = aggregateOccupancy(input.events, window, scope);
  const previous =
    input.previousWindow && input.previousEvents
      ? aggregateOccupancy(
          input.previousEvents,
          normalizeReportMetricWindow(input.previousWindow),
          scope,
        )
      : undefined;

  const hourly = current.hourlyRows
    .map((row) => ({
      bucketStart: row.bucketStart,
      bucketStartIso: row.bucketStartIso,
      label: row.label,
      count: row.sampleCount > 0 ? roundTo(row.count / row.sampleCount, 1) : 0,
      sampleCount: row.sampleCount,
    }))
    .sort((left, right) => left.bucketStart - right.bucketStart);

  const latestOccupancy = sumCameraSnapshot(current.latestByCamera);
  const peakObservation = current.peakObservation;

  return {
    totalOccupancy:
      current.totalSamples > 0 ? roundTo(current.totalSum / current.totalSamples, 1) : undefined,
    latestOccupancy: current.latestByCamera.size > 0 ? latestOccupancy : undefined,
    peakOccupancy: peakObservation?.count,
    peakTime: peakObservation ? formatClockLabel(peakObservation.ts) : undefined,
    peakBucketStartIso: peakObservation
      ? new Date(hourStart(peakObservation.ts)).toISOString()
      : undefined,
    hourly,
    occupancyCurve: [...hourly],
    segments: buildSegmentMetrics(current, previous),
    floorPerformance: buildFloorPerformance(current, input.floorNamesById),
    sampleHours: hourly.filter((bucket) => bucket.sampleCount > 0).length,
  };
}

export function buildWindowScopedAnalyticsMetrics(
  input: BuildWindowScopedAnalyticsMetricsInput,
): WindowScopedAnalyticsMetrics {
  const window = normalizeReportMetricWindow(input.window);
  const scope = normalizeScope(input.scope);

  const footfallItems = input.footfallItems.filter((item) =>
    matchesScope(item, scope, ['perimeterIds', 'footfallPerimeterIds', 'cameraIds', 'agentIds']),
  );
  const perimeterItems = input.perimeterItems.filter((item) =>
    matchesScope(item, scope, ['perimeterIds', 'cameraIds', 'agentIds']),
  );

  const footfallEventMap = aggregateFootfallEvents(input.footfallEvents, window, scope);
  const perimeterEventMap = aggregatePerimeterEvents(input.perimeterEvents, window, scope);

  const footfallEntries = buildFootfallEntries(footfallItems, footfallEventMap).sort(
    (left, right) =>
      compareNumberDesc(left.totalIn, right.totalIn) ||
      compareText(left.location, right.location) ||
      compareText(left.cameraId, right.cameraId) ||
      compareText(left.perimeterId, right.perimeterId),
  );

  const hasFootfallObservations = footfallEntries.length > 0;
  const totalIn = hasFootfallObservations
    ? footfallEntries.reduce((sum, entry) => sum + entry.totalIn, 0)
    : undefined;
  const totalOut = hasFootfallObservations
    ? footfallEntries.reduce((sum, entry) => sum + entry.totalOut, 0)
    : undefined;
  const hourlyFootfall = buildHourlyFootfall(footfallEventMap);
  const peakFootfall = hourlyFootfall.reduce<ReportHourBucket | undefined>((best, current) => {
    if (current.count <= 0) {
      return best;
    }
    if (!best) {
      return current;
    }
    if (current.count > best.count) {
      return current;
    }
    if (current.count < best.count) {
      return best;
    }
    return current.bucketStart < best.bucketStart ? current : best;
  }, undefined);

  const perimeters = buildPerimeterMetrics(perimeterItems, perimeterEventMap).sort(
    (left, right) =>
      compareNumberDesc(left.avgOccupancy, right.avgOccupancy) ||
      compareNumberDesc(left.maxOccupancy, right.maxOccupancy) ||
      compareText(left.zone, right.zone) ||
      compareText(left.cameraId, right.cameraId) ||
      compareText(left.perimeterId, right.perimeterId),
  );

  const conversion = buildConversionFunnel(footfallItems, footfallEventMap);
  const leaderboards = buildLeaderboards(footfallItems, perimeters, footfallEventMap);
  const hotColdZones = buildHotColdZones(footfallEntries, perimeters);

  const report: WindowScopedAnalyticsMetrics = {
    footfall: {
      totalIn,
      totalOut,
      netTally: totalIn !== undefined && totalOut !== undefined ? totalIn - totalOut : undefined,
      peakHour: peakFootfall?.label,
      peakBucketStartIso: peakFootfall?.bucketStartIso,
      entries: footfallEntries,
    },
    perimeters,
    hourlyFootfall,
  };

  if (hotColdZones) {
    report.hotColdZones = hotColdZones;
  }

  if (conversion.length > 0) {
    report.conversionFunnel = conversion;
    report.avgCaptureRate = roundTo(
      conversion.reduce((sum, entry) => sum + entry.captureRate, 0) / conversion.length,
      1,
    );
    report.topConversionStore = {
      name: conversion[0].storeName,
      rate: conversion[0].captureRate,
      passage: conversion[0].fromPassage,
    };
  }

  if (leaderboards) {
    report.leaderboards = leaderboards;
  }

  return report;
}

type FloorAggregate = {
  floorId: string;
  sum: number;
  sampleCount: number;
  peakCount: number;
  peakTs?: number;
  peakObservation?: { count: number; ts: number };
  latestByCamera: Map<string, { count: number; ts: number }>;
  hourlyBuckets: Map<number, BucketStat>;
  segmentStats: Record<ReportSegmentKey, BucketStat>;
};

type OccupancyObservationSet = {
  hourlyRows: HourSeriesRow[];
  latestByCamera: Map<string, { count: number; ts: number; floorId: string }>;
  zoneStatsByFloor: Map<string, Map<string, BucketStat>>;
  floorStats: Map<string, FloorAggregate>;
  totalSum: number;
  totalSamples: number;
  peakObservation?: { count: number; ts: number };
};

function aggregateOccupancy(
  events: ReadonlyArray<OccupancyMetricEvent>,
  window: ReportMetricWindow,
  scope: NormalizedScope,
): OccupancyObservationSet {
  const hourlyRows = new Map<number, HourSeriesRow>();
  const latestByCamera = new Map<string, { count: number; ts: number; floorId: string }>();
  const zoneStatsByFloor = new Map<string, Map<string, BucketStat>>();
  const floorStats = new Map<string, FloorAggregate>();
  let totalSum = 0;
  let totalSamples = 0;
  let peakObservation: { count: number; ts: number } | undefined;

  for (const event of events) {
    if (
      !isWithinWindow(event.ts, window) ||
      !matchesScope(event, scope, ['cameraIds', 'floorIds', 'agentIds'])
    ) {
      continue;
    }

    const count = toFiniteNumber(event.peopleCount);
    if (count === undefined) {
      continue;
    }

    const bucketStart = hourStart(event.ts);
    const floorId = normalizeId(event.floorId) ?? normalizeId(event.cameraId) ?? 'unknown-floor';
    const zoneName = normalizeId(event.zoneName) ?? 'Unknown zone';

    const row = getOrCreateHourRow(hourlyRows, bucketStart);
    row.count += count;
    row.sampleCount += 1;
    row.floorTotals.set(floorId, (row.floorTotals.get(floorId) ?? 0) + count);

    totalSum += count;
    totalSamples += 1;
    if (
      !peakObservation ||
      count > peakObservation.count ||
      (count === peakObservation.count && event.ts < peakObservation.ts)
    ) {
      peakObservation = { count, ts: event.ts };
    }

    const latestCamera = latestByCamera.get(event.cameraId);
    if (
      !latestCamera ||
      event.ts > latestCamera.ts ||
      (event.ts === latestCamera.ts && count > latestCamera.count)
    ) {
      latestByCamera.set(event.cameraId, { count, ts: event.ts, floorId });
    }

    const floor = getOrCreateFloorAggregate(floorStats, floorId);
    const floorLatest = floor.latestByCamera.get(event.cameraId);
    if (
      !floorLatest ||
      event.ts > floorLatest.ts ||
      (event.ts === floorLatest.ts && count > floorLatest.count)
    ) {
      floor.latestByCamera.set(event.cameraId, { count, ts: event.ts });
    }

    floor.sum += count;
    floor.sampleCount += 1;
    if (
      count > floor.peakCount ||
      (count === floor.peakCount && (floor.peakTs === undefined || event.ts < floor.peakTs))
    ) {
      floor.peakCount = count;
      floor.peakTs = event.ts;
      floor.peakObservation = { count, ts: event.ts };
    }

    const floorHour = getOrCreateBucketStat(floor.hourlyBuckets, bucketStart);
    floorHour.sum += count;
    floorHour.sampleCount += 1;

    const segment = getSegmentKey(event.ts);
    floor.segmentStats[segment].sum += count;
    floor.segmentStats[segment].sampleCount += 1;

    const floorZoneStats = getOrCreateZoneStats(zoneStatsByFloor, floorId);
    const zone = getOrCreateBucketStat(floorZoneStats, zoneName);
    zone.sum += count;
    zone.sampleCount += 1;
  }

  const orderedBuckets = Array.from(hourlyRows.values()).sort(
    (left, right) => left.bucketStart - right.bucketStart,
  );

  return {
    hourlyRows: orderedBuckets,
    latestByCamera,
    zoneStatsByFloor,
    floorStats,
    totalSum,
    totalSamples,
    peakObservation,
  };
}

function buildSegmentMetrics(
  current: OccupancyObservationSet,
  previous?: OccupancyObservationSet,
): ReportSegmentMetric[] {
  return SEGMENT_KEYS.map((key) => {
    const currentStat = summarizeBucketStats(
      Array.from(current.floorStats.values()).map((floor) => floor.segmentStats[key]),
    );
    const currentAvg =
      currentStat.sampleCount > 0
        ? roundTo(currentStat.sum / currentStat.sampleCount, 1)
        : undefined;

    const previousStat = previous
      ? summarizeBucketStats(
          Array.from(previous.floorStats.values()).map((floor) => floor.segmentStats[key]),
        )
      : undefined;
    const previousAvg =
      previousStat && previousStat.sampleCount > 0
        ? roundTo(previousStat.sum / previousStat.sampleCount, 1)
        : undefined;

    const trendPct =
      currentAvg !== undefined && previousAvg !== undefined
        ? previousAvg === 0
          ? currentAvg === 0
            ? 0
            : undefined
          : roundTo(((currentAvg - previousAvg) / previousAvg) * 100, 1)
        : undefined;

    return {
      key,
      avgOccupancy: currentAvg,
      previousAvgOccupancy: previousAvg,
      trendPct,
      hourCount: current.hourlyRows.filter(
        (bucket) => getSegmentKey(bucket.bucketStart) === key && bucket.sampleCount > 0,
      ).length,
    };
  });
}

function buildFloorPerformance(
  current: OccupancyObservationSet,
  floorNamesById?: FloorNameLookup,
): ReportFloorPerformance[] {
  return Array.from(current.floorStats.values())
    .map((floor) => {
      const floorLabel = resolveFloorName(floor.floorId, floorNamesById);
      const latestOccupancy = sumLatestByCamera(floor.latestByCamera);
      const avgOccupancy =
        floor.sampleCount > 0 ? roundTo(floor.sum / floor.sampleCount, 1) : undefined;
      const peakPeriod = floor.peakObservation
        ? formatClockLabel(floor.peakObservation.ts)
        : undefined;
      const floorZones = current.zoneStatsByFloor.get(floor.floorId);
      const topZone = floorZones ? pickZoneName(floorZones, 'desc') : undefined;
      const lowZone = floorZones ? pickZoneName(floorZones, 'asc') : undefined;

      return {
        floorId: floor.floorId,
        floor: floorLabel,
        totalCount: floor.latestByCamera.size > 0 ? latestOccupancy : undefined,
        avgOccupancy,
        peakCount: floor.peakObservation ? floor.peakCount : undefined,
        peakPeriod,
        segments: {
          morning: formatFloorSegment(floor.segmentStats.morning),
          afternoon: formatFloorSegment(floor.segmentStats.afternoon),
          evening: formatFloorSegment(floor.segmentStats.evening),
        },
        topZone,
        lowZone,
        sampleHours: Array.from(floor.hourlyBuckets.values()).filter(
          (bucket) => bucket.sampleCount > 0,
        ).length,
      };
    })
    .sort(
      (left, right) =>
        compareNumberDesc(left.totalCount, right.totalCount) ||
        compareText(left.floor, right.floor) ||
        compareText(left.floorId, right.floorId),
    );
}

function aggregateFootfallEvents(
  events: ReadonlyArray<ReportMetricEvent>,
  window: ReportMetricWindow,
  scope: NormalizedScope,
) {
  const map = new Map<string, FootfallAggregate>();

  for (const event of events) {
    if (
      !isWithinWindow(event.ts, window) ||
      !matchesScope(event, scope, ['perimeterIds', 'footfallPerimeterIds', 'cameraIds', 'agentIds'])
    ) {
      continue;
    }

    const perimeterId = normalizeId(event.perimeterId);
    if (!perimeterId) {
      continue;
    }

    const incoming = resolveIncomingCount(event);
    const outgoing = resolveOutgoingCount(event);
    const flow = resolveFlowCount(event);
    const bucketStart = hourStart(event.ts);
    const current = map.get(perimeterId) ?? {
      byHour: new Map<number, BucketStat>(),
      byHourFlow: new Map<number, BucketStat>(),
      totalIn: 0,
      totalOut: 0,
      sampleCount: 0,
    };

    if (incoming !== undefined) {
      current.totalIn += incoming;
      const byHour = getOrCreateBucketStat(current.byHour, bucketStart);
      byHour.sum += incoming;
      byHour.sampleCount += 1;
    }
    if (outgoing !== undefined) {
      current.totalOut += outgoing;
    }
    if (flow !== undefined) {
      const byHourFlow = getOrCreateBucketStat(current.byHourFlow, bucketStart);
      byHourFlow.sum += flow;
      byHourFlow.sampleCount += 1;
    }
    if (incoming !== undefined || outgoing !== undefined || flow !== undefined) {
      current.sampleCount += 1;
      map.set(perimeterId, current);
    }
  }

  return map;
}

function aggregatePerimeterEvents(
  events: ReadonlyArray<ReportMetricEvent>,
  window: ReportMetricWindow,
  scope: NormalizedScope,
) {
  const map = new Map<
    string,
    {
      byHour: Map<number, BucketStat>;
      sampleCount: number;
      latestCount?: number;
    }
  >();

  for (const event of events) {
    if (
      !isWithinWindow(event.ts, window) ||
      !matchesScope(event, scope, ['perimeterIds', 'cameraIds', 'agentIds'])
    ) {
      continue;
    }

    const perimeterId = normalizeId(event.perimeterId);
    if (!perimeterId) {
      continue;
    }

    const count = resolveMeasurementCount(event);
    if (count === undefined) {
      continue;
    }

    const bucketStart = hourStart(event.ts);
    const current = map.get(perimeterId) ?? {
      byHour: new Map<number, BucketStat>(),
      sampleCount: 0,
      latestCount: undefined,
    };
    const bucket = getOrCreateBucketStat(current.byHour, bucketStart);
    bucket.sum += count;
    bucket.sampleCount += 1;
    current.sampleCount += 1;
    current.latestCount =
      current.latestCount === undefined ? count : Math.max(current.latestCount, count);
    map.set(perimeterId, current);
  }

  return map;
}

function buildFootfallEntries(
  items: ReadonlyArray<ReportMetricItem>,
  eventMap: Map<string, FootfallAggregate>,
): ReportFootfallEntry[] {
  return items.flatMap((item) => {
    const aggregate = eventMap.get(item.id);
    if (!aggregate || aggregate.sampleCount === 0) {
      return [];
    }
    const totalIn = aggregate.totalIn;
    const totalOut = aggregate.totalOut;
    const busiest = pickBusiestHour(aggregate.byHour);

    return [
      {
        perimeterId: item.id,
        location: normalizeMetricLabel(item.label) ?? normalizeMetricLabel(item.slug) ?? item.id,
        cameraId: normalizeId(item.cameraId),
        totalIn,
        totalOut,
        netTally: totalIn - totalOut,
        totalFlow: totalIn + totalOut,
        busiestHour: busiest?.label,
        busiestBucketStartIso: busiest?.bucketStartIso,
        sampleCount: aggregate.sampleCount,
        category: normalizeMetricLabel(item.category),
      },
    ];
  });
}

function buildPerimeterMetrics(
  items: ReadonlyArray<ReportMetricItem>,
  eventMap: Map<
    string,
    {
      byHour: Map<number, BucketStat>;
      sampleCount: number;
      latestCount?: number;
    }
  >,
): ReportPerimeterMetric[] {
  return items.flatMap((item) => {
    const aggregate = eventMap.get(item.id);
    if (!aggregate || aggregate.sampleCount === 0) {
      return [];
    }
    const hourlyStats = Array.from(aggregate.byHour.values());
    const summed = summarizeBucketStats(hourlyStats);
    const hasWindowSamples = summed.sampleCount > 0;
    const avgOccupancy = hasWindowSamples ? roundTo(summed.sum / summed.sampleCount, 1) : 0;

    return [
      {
        perimeterId: item.id,
        zone: normalizeMetricLabel(item.label) ?? normalizeMetricLabel(item.slug) ?? item.id,
        cameraId: normalizeId(item.cameraId),
        avgOccupancy,
        maxOccupancy: aggregate.latestCount !== undefined ? aggregate.latestCount : 0,
        windowFlow: hasWindowSamples ? summed.sum : 0,
        sampleCount: aggregate.sampleCount,
      },
    ];
  });
}

function buildHourlyFootfall(eventMap: Map<string, FootfallAggregate>): ReportHourBucket[] {
  const buckets = new Map<number, BucketStat>();
  for (const aggregate of eventMap.values()) {
    for (const [bucketStart, value] of aggregate.byHour.entries()) {
      const bucket = getOrCreateBucketStat(buckets, bucketStart);
      bucket.sum += value.sum;
      bucket.sampleCount += value.sampleCount;
    }
  }

  return Array.from(buckets.entries())
    .map(([bucketStart, stat]) => ({
      bucketStart,
      bucketStartIso: new Date(bucketStart).toISOString(),
      label: formatHourLabel(bucketStart),
      count: stat.sum,
      sampleCount: stat.sampleCount,
    }))
    .sort((left, right) => left.bucketStart - right.bucketStart);
}

function buildConversionFunnel(
  items: ReadonlyArray<ReportMetricItem>,
  eventMap: Map<string, FootfallAggregate>,
): ReportConversionEntry[] {
  const passages = items.filter(
    (item) => isPassageItem(item) && (eventMap.get(item.id)?.sampleCount ?? 0) > 0,
  );
  const stores = items.filter(
    (item) => isStoreItem(item) && (eventMap.get(item.id)?.sampleCount ?? 0) > 0,
  );
  if (passages.length === 0 || stores.length === 0) {
    return [];
  }

  return stores
    .map((store) => {
      const match = selectPassageForStore(store, passages);
      if (!match) {
        return null;
      }

      const storeEntries = eventMap.get(store.id)?.totalIn ?? 0;
      const passageTraffic = eventMap.get(match.item.id)?.totalIn ?? 0;
      if (passageTraffic <= 0) {
        return null;
      }

      return {
        storeId: store.id,
        storeName:
          normalizeMetricLabel(store.label) ?? normalizeMetricLabel(store.slug) ?? store.id,
        captureRate: roundTo((storeEntries / passageTraffic) * 100, 1),
        fromPassage:
          normalizeMetricLabel(match.item.label) ??
          normalizeMetricLabel(match.item.slug) ??
          match.item.id,
        fromPassageId: match.item.id,
        storeEntries,
        passageTraffic,
        matchBasis: match.matchBasis,
      } satisfies ReportConversionEntry;
    })
    .filter((entry): entry is ReportConversionEntry => Boolean(entry))
    .sort(
      (left, right) =>
        compareNumberDesc(left.captureRate, right.captureRate) ||
        compareText(left.storeName, right.storeName) ||
        compareText(left.fromPassage, right.fromPassage) ||
        compareText(left.storeId, right.storeId),
    );
}

function buildLeaderboards(
  items: ReadonlyArray<ReportMetricItem>,
  perimeters: ReadonlyArray<ReportPerimeterMetric>,
  eventMap: Map<string, FootfallAggregate>,
): ReportLeaderboards | undefined {
  const byVolume = items
    .filter((item) => isPassageItem(item) && (eventMap.get(item.id)?.sampleCount ?? 0) > 0)
    .map((item) => ({
      item,
      name: normalizeMetricLabel(item.label) ?? normalizeMetricLabel(item.slug) ?? item.id,
      entries: eventMap.get(item.id)?.totalIn ?? 0,
    }))
    .sort(
      (left, right) =>
        compareNumberDesc(left.entries, right.entries) ||
        compareText(left.name, right.name) ||
        compareText(left.item.cameraId, right.item.cameraId) ||
        compareText(left.item.id, right.item.id),
    )
    .slice(0, 5)
    .map((entry) => ({ name: entry.name, entries: entry.entries }));

  const byDensity = perimeters
    .map((item) => ({ item, name: item.zone, count: item.avgOccupancy }))
    .sort(
      (left, right) =>
        compareNumberDesc(left.count, right.count) ||
        compareText(left.name, right.name) ||
        compareText(left.item.perimeterId, right.item.perimeterId),
    )
    .slice(0, 5)
    .map((entry) => ({ name: entry.name, count: roundTo(entry.count, 1) }));

  const byDwellTime: Array<{ name: string; minutes: number }> = [];

  if (byVolume.length === 0 && byDensity.length === 0 && byDwellTime.length === 0) {
    return undefined;
  }

  return {
    byVolume,
    byDensity,
    byDwellTime,
  };
}

function buildHotColdZones(
  footfallEntries: ReadonlyArray<ReportFootfallEntry>,
  perimeters: ReadonlyArray<ReportPerimeterMetric>,
):
  | {
      hot: ReportHotColdZone[];
      cold: ReportHotColdZone[];
    }
  | undefined {
  const combined: Array<
    ReportHotColdZone & {
      sortName: string;
      sortKey: number;
    }
  > = [
    ...footfallEntries.map((entry) => ({
      perimeterId: entry.perimeterId,
      name: entry.location,
      flow: entry.totalIn,
      peakPeriod: entry.busiestHour,
      peakBucketStartIso: entry.busiestBucketStartIso,
      sampleCount: entry.sampleCount,
      basis: 'window_flow' as const,
      sortName: entry.location,
      sortKey: entry.totalIn,
    })),
    ...perimeters.map((entry) => ({
      perimeterId: entry.perimeterId,
      name: entry.zone,
      flow: entry.windowFlow,
      peakPeriod: undefined,
      peakBucketStartIso: undefined,
      sampleCount: entry.sampleCount,
      basis: 'window_flow' as const,
      sortName: entry.zone,
      sortKey: entry.windowFlow,
    })),
  ];

  if (combined.length === 0) {
    return undefined;
  }

  const hot = stableSort(combined, (left, right) => {
    return (
      compareNumberDesc(left.sortKey, right.sortKey) ||
      compareText(left.sortName, right.sortName) ||
      compareText(left.perimeterId, right.perimeterId)
    );
  })
    .slice(0, 3)
    .map(stripHotColdSortMetadata);

  const cold = stableSort(combined, (left, right) => {
    return (
      compareNumberAsc(left.sortKey, right.sortKey) ||
      compareText(left.sortName, right.sortName) ||
      compareText(left.perimeterId, right.perimeterId)
    );
  })
    .slice(0, 3)
    .map(stripHotColdSortMetadata);

  return { hot, cold };
}

function stripHotColdSortMetadata(
  value: ReportHotColdZone & {
    sortName: string;
    sortKey: number;
  },
): ReportHotColdZone {
  return {
    perimeterId: value.perimeterId,
    name: value.name,
    flow: value.flow,
    peakPeriod: value.peakPeriod,
    peakBucketStartIso: value.peakBucketStartIso,
    sampleCount: value.sampleCount,
    basis: value.basis,
  };
}

function selectPassageForStore(
  store: ReportMetricItem,
  passages: ReadonlyArray<ReportMetricItem>,
): { item: ReportMetricItem; matchBasis: 'camera' | 'agent' } | undefined {
  const cameraMatches = passages.filter(
    (passage) =>
      normalizeId(passage.cameraId) &&
      normalizeId(passage.cameraId) === normalizeId(store.cameraId),
  );
  const agentMatches = passages.filter(
    (passage) =>
      normalizeId(passage.agentId) && normalizeId(passage.agentId) === normalizeId(store.agentId),
  );

  const rankedMatches = [
    ...cameraMatches.map((item) => ({ item, score: 2, matchBasis: 'camera' as const })),
    ...agentMatches.map((item) => ({ item, score: 1, matchBasis: 'agent' as const })),
  ];

  const selected =
    rankedMatches.length > 0
      ? rankedMatches.sort((left, right) => {
          return (
            compareNumberDesc(left.score, right.score) ||
            compareNumberDesc(
              resolveItemCount(left.item.totalIn, undefined),
              resolveItemCount(right.item.totalIn, undefined),
            ) ||
            compareText(
              normalizeMetricLabel(left.item.label) ??
                normalizeMetricLabel(left.item.slug) ??
                left.item.id,
              normalizeMetricLabel(right.item.label) ??
                normalizeMetricLabel(right.item.slug) ??
                right.item.id,
            ) ||
            compareText(left.item.id, right.item.id)
          );
        })[0]
      : passages.length > 0
        ? passages
            .map((item) => ({ item, score: 0, matchBasis: 'agent' as const }))
            .sort((left, right) => {
              return (
                compareNumberDesc(
                  resolveItemCount(left.item.totalIn, undefined),
                  resolveItemCount(right.item.totalIn, undefined),
                ) ||
                compareText(
                  normalizeMetricLabel(left.item.label) ??
                    normalizeMetricLabel(left.item.slug) ??
                    left.item.id,
                  normalizeMetricLabel(right.item.label) ??
                    normalizeMetricLabel(right.item.slug) ??
                    right.item.id,
                ) ||
                compareText(left.item.id, right.item.id)
              );
            })[0]
        : undefined;

  return selected ? { item: selected.item, matchBasis: selected.matchBasis } : undefined;
}

function pickBusiestHour(map: Map<number, BucketStat> | undefined) {
  if (!map || map.size === 0) {
    return undefined;
  }

  let bestBucket: number | undefined;
  let bestCount = Number.NEGATIVE_INFINITY;
  for (const [bucketStart, stat] of map.entries()) {
    if (
      stat.sum > bestCount ||
      (stat.sum === bestCount && (bestBucket === undefined || bucketStart < bestBucket))
    ) {
      bestBucket = bucketStart;
      bestCount = stat.sum;
    }
  }

  if (bestBucket === undefined) {
    return undefined;
  }

  return {
    label: formatHourLabel(bestBucket),
    bucketStartIso: new Date(bestBucket).toISOString(),
  };
}

function summarizeBucketStats(values: Array<BucketStat | undefined>) {
  return values.reduce<BucketStat>(
    (accumulator, value) => {
      if (!value) {
        return accumulator;
      }
      accumulator.sum += value.sum;
      accumulator.sampleCount += value.sampleCount;
      return accumulator;
    },
    { sum: 0, sampleCount: 0 },
  );
}

function formatFloorSegment(stat: BucketStat) {
  if (stat.sampleCount === 0) {
    return undefined;
  }
  return roundTo(stat.sum / stat.sampleCount, 1);
}

function resolveItemCount(value: number | null | undefined, fallback?: number): number {
  const normalized = toFiniteNumber(value);
  if (normalized !== undefined) {
    return normalized;
  }
  return fallback ?? 0;
}

function resolveIncomingCount(event: ReportMetricEvent): number | undefined {
  return toFiniteNumber(event.countIn) ?? toFiniteNumber(event.count) ?? undefined;
}

function resolveOutgoingCount(event: ReportMetricEvent): number | undefined {
  return toFiniteNumber(event.countOut) ?? undefined;
}

function resolveFlowCount(event: ReportMetricEvent): number | undefined {
  return (
    toFiniteNumber(event.count) ??
    toFiniteNumber(event.countIn) ??
    toFiniteNumber(event.countOut) ??
    undefined
  );
}

function resolveMeasurementCount(event: ReportMetricEvent): number | undefined {
  return (
    toFiniteNumber(event.count) ??
    toFiniteNumber(event.countIn) ??
    toFiniteNumber(event.countOut) ??
    undefined
  );
}

function sumLatestByCamera(map: Map<string, { count: number; ts: number }>) {
  let total = 0;
  for (const value of map.values()) {
    total += value.count;
  }
  return total;
}

function sumCameraSnapshot(map: Map<string, { count: number; ts: number; floorId: string }>) {
  let total = 0;
  for (const value of map.values()) {
    total += value.count;
  }
  return total;
}

function matchesScope(
  record: ScopeRecord,
  scope: NormalizedScope,
  keys: Array<keyof NormalizedScope>,
) {
  const activeSets = keys
    .map((key) => scope[key])
    .filter((value): value is Set<string> => Boolean(value));
  if (activeSets.length === 0) {
    return true;
  }

  const values = [record.cameraId, record.floorId, record.agentId, record.id, record.perimeterId]
    .map((value) => normalizeId(value))
    .filter((value): value is string => Boolean(value));

  return values.some((value) => activeSets.some((set) => set.has(value)));
}

function normalizeScope(scope?: ReportMetricScope): NormalizedScope {
  if (!scope) {
    return {};
  }

  return {
    cameraIds: normalizeSet(scope.cameraIds),
    floorIds: normalizeSet(scope.floorIds),
    agentIds: normalizeSet(scope.agentIds),
    perimeterIds: normalizeSet(scope.perimeterIds),
    footfallPerimeterIds: normalizeSet(scope.footfallPerimeterIds),
  };
}

function normalizeSet(values?: Iterable<string>) {
  if (!values) {
    return undefined;
  }

  const normalized = new Set<string>();
  for (const value of values) {
    const trimmed = normalizeId(value);
    if (trimmed) {
      normalized.add(trimmed);
    }
  }

  return normalized.size > 0 ? normalized : undefined;
}

function getOrCreateHourRow(rows: Map<number, HourSeriesRow>, bucketStart: number) {
  const existing = rows.get(bucketStart);
  if (existing) {
    return existing;
  }

  const created: HourSeriesRow = {
    bucketStart,
    bucketStartIso: new Date(bucketStart).toISOString(),
    label: formatHourLabel(bucketStart),
    count: 0,
    sampleCount: 0,
    floorTotals: new Map<string, number>(),
  };
  rows.set(bucketStart, created);
  return created;
}

function getOrCreateFloorAggregate(floorStats: Map<string, FloorAggregate>, floorId: string) {
  const existing = floorStats.get(floorId);
  if (existing) {
    return existing;
  }

  const created = {
    floorId,
    sum: 0,
    sampleCount: 0,
    peakCount: 0,
    peakTs: undefined as number | undefined,
    peakObservation: undefined as { count: number; ts: number } | undefined,
    latestByCamera: new Map<string, { count: number; ts: number }>(),
    hourlyBuckets: new Map<number, BucketStat>(),
    segmentStats: {
      morning: { sum: 0, sampleCount: 0 },
      afternoon: { sum: 0, sampleCount: 0 },
      evening: { sum: 0, sampleCount: 0 },
    },
  };
  floorStats.set(floorId, created);
  return created;
}

function getOrCreateZoneStats(
  zoneStatsByFloor: Map<string, Map<string, BucketStat>>,
  floorId: string,
) {
  const existing = zoneStatsByFloor.get(floorId);
  if (existing) {
    return existing;
  }

  const created = new Map<string, BucketStat>();
  zoneStatsByFloor.set(floorId, created);
  return created;
}

function getOrCreateBucketStat<T extends BucketStat>(
  buckets: Map<number | string, T>,
  key: number | string,
) {
  const existing = buckets.get(key);
  if (existing) {
    return existing;
  }

  const created = { sum: 0, sampleCount: 0 } as T;
  buckets.set(key, created);
  return created;
}

function hourStart(ts: number) {
  return Math.floor(ts / HOUR_MS) * HOUR_MS;
}

function formatHourLabel(bucketStart: number) {
  return new Date(bucketStart).toISOString().slice(11, 16);
}

function formatClockLabel(ts: number) {
  return new Date(ts).toISOString().slice(11, 16);
}

function getSegmentKey(ts: number): ReportSegmentKey {
  const hour = new Date(ts).getUTCHours();
  if (hour < 12) {
    return 'morning';
  }
  if (hour < 18) {
    return 'afternoon';
  }
  return 'evening';
}

function resolveFloorName(floorId: string, lookup?: FloorNameLookup) {
  if (!lookup) {
    return floorId;
  }
  const name =
    lookup instanceof Map
      ? lookup.get(floorId)
      : (lookup as Record<string, string | undefined>)[floorId];
  return normalizeMetricLabel(name) ?? floorId;
}

function pickZoneName(zoneStats: Map<string, BucketStat>, direction: 'asc' | 'desc') {
  const entries = Array.from(zoneStats.entries()).map(([name, stat]) => ({
    name,
    avg: stat.sampleCount > 0 ? stat.sum / stat.sampleCount : 0,
  }));
  if (entries.length === 0) {
    return undefined;
  }

  const sorted = stableSort(entries, (left, right) => {
    return (
      (direction === 'desc'
        ? compareNumberDesc(left.avg, right.avg)
        : compareNumberAsc(left.avg, right.avg)) || compareText(left.name, right.name)
    );
  });

  return sorted[0]?.name;
}

function normalizeMetricLabel(value: unknown) {
  if (typeof value !== 'string') {
    return undefined;
  }
  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized || undefined;
}

function isPassageItem(item: ReportMetricItem) {
  const category = normalizeId(item.category);
  return (
    item.is_passage === true ||
    item.is_mall_entry === true ||
    category === 'entry' ||
    category === 'passage'
  );
}

function isStoreItem(item: ReportMetricItem) {
  const category = normalizeId(item.category);
  return item.is_stall_entry === true || category === 'store' || category === 'stall';
}

function normalizeId(value: unknown) {
  if (typeof value !== 'string') {
    return undefined;
  }
  const normalized = value.trim();
  return normalized || undefined;
}

function toFiniteNumber(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function isWithinWindow(ts: number, window: ReportMetricWindow) {
  return ts >= window.from && ts < window.to;
}

function roundTo(value: number, digits: number) {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}
