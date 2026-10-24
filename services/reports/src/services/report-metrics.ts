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
  provenance?: {
    responseVersion: string;
    contractVersion: number;
    metric: string;
    unit: string;
    calculation: string;
    scope: { kind: string; id: string; label: string };
    quality: { state: string };
    source: { perimeterOrBoundaryIds: string[]; methodVersion: string; exactness: string } | null;
  };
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
  const sourceMetadata = record(source) && Array.isArray(source.perimeterOrBoundaryIds) &&
    source.perimeterOrBoundaryIds.length > 0 && source.perimeterOrBoundaryIds.every(text) &&
    text(source.methodVersion) && ['direct_observation', 'exact_post_cutover', 'sampled_legacy'].includes(String(source.exactness))
    ? {perimeterOrBoundaryIds:[...source.perimeterOrBoundaryIds] as string[], methodVersion:String(source.methodVersion), exactness:String(source.exactness)} : null;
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
    sourceMetadata !== null
  ) {
    return {
      status: 'available',
      value: value.value,
      observedAt: value.observedAt,
      businessDate: text(value.businessDate) ? value.businessDate : undefined,
      timezone: text(value.timezone) ? value.timezone : undefined,
      timePolicyVersion:
        value.timePolicyVersion === null ? undefined : Number(value.timePolicyVersion),
      provenance: {
        responseVersion: value.responseVersion,
        contractVersion: value.contractVersion,
        metric, unit: expectedUnit, calculation: expectedCalculation,
        scope: { kind: String(scope.kind), id: String(scope.id), label: String(scope.label) },
        quality: { state: String(quality.state) },
        source: sourceMetadata,
      },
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
      ...(text(value.businessDate) && /^\d{4}-\d{2}-\d{2}$/.test(value.businessDate) &&
        Number.isFinite(Date.parse(value.businessDate + 'T00:00:00.000Z')) && new Date(value.businessDate + 'T00:00:00.000Z').toISOString().slice(0,10) === value.businessDate &&
        ianaTimezone(value.timezone) && Number.isSafeInteger(value.timePolicyVersion) && Number(value.timePolicyVersion) >= 1
        ? {businessDate:value.businessDate, timezone:value.timezone, timePolicyVersion:Number(value.timePolicyVersion)} : {}),
      provenance: {
        responseVersion: value.responseVersion, contractVersion: value.contractVersion,
        metric, unit: expectedUnit, calculation: expectedCalculation,
        scope: { kind: String(scope.kind), id: String(scope.id), label: String(scope.label) },
        quality: { state: String(quality.state) }, source: sourceMetadata,
      },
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

/** Audit the emitted metrics, not IDs, clock fields, revisions or evidence bookkeeping.
 * Missing owner metadata stays unsupported; capture time is never an event watermark.
 */
export function buildReportMetricAudit(snapshot: Record<string, unknown>, tenantId: string) {
  const template = record(snapshot.template) ? snapshot.template : {};
  const meta = record(template.meta) ? template.meta : {};
  const context = record(meta.runContext) ? meta.runContext : {};
  const access = record(snapshot.accessScope) ? snapshot.accessScope : null;
  const authorizedScope = (access?.basis === 'topology_owner_v1' || access?.basis === 'topology_tenant_owner_v1') && access.tenantId === tenantId &&
    text(access.siteId) && Array.isArray(access.cameraIds) && access.cameraIds.every(text)
    ? { tenantId, siteId: access.siteId, cameraIds: [...access.cameraIds], basis: access.basis } : null;
  const interval = { from: utcInstant(meta.dateFrom) ? meta.dateFrom : null,
    to: utcInstant(meta.dateTo) ? meta.dateTo : null, bounds: '[from,to)' };
  const reportTimezone = ianaTimezone(context.timezone) ? context.timezone : null;
  const facts = record(template.operatorFacts) ? template.operatorFacts : {};
  const boundaries = Array.isArray(facts.boundaries) ? facts.boundaries : [];
  const incident = record(template.incidentFacts) ? template.incidentFacts : {};
  const incidentSnapshot = record(incident.reportSnapshot) ? incident.reportSnapshot : {};
  const siteFacts = record(template.siteFacts) ? template.siteFacts : {};
  const siteSources = record(siteFacts.sources) ? siteFacts.sources : {};
  const forecast = record(template.forecast) ? template.forecast : {};
  const evidence = record(template.evidence) ? template.evidence : {};
  const audit: Record<string, Record<string, unknown>> = {};
  const units: Record<string, string> = {
    mallPeopleEstimate:'people', totalOccupancy:'people', peakOccupancy:'people', avgOccupancy:'people',
    maxOccupancy:'people', totalCount:'people', peakCount:'people', queueDepth:'people', occupancy:'people', subjectCount:'people',
    cameraHealth:'percent', utilizationPct:'percent', captureRate:'percent', avgCaptureRate:'percent',
    systemUptimePct:'percent', coveragePct:'percent', pct:'percent', rate:'percent',
    cameraTotal:'cameras', cameraOffline:'cameras', camerasOnline:'cameras', camerasTotal:'cameras',
    configuredCameras:'cameras', onlineCameras:'cameras', degradedCameras:'cameras', confirmedOfflineCameras:'cameras', unreportedCameras:'cameras',
    floorsMonitored:'floors', activeZones:'zones', totalEntries:'crossings', totalIn:'crossings', totalOut:'crossings',
    netTally:'crossings', totalFlow:'crossings', entries:'crossings', storeEntries:'crossings', passageTraffic:'crossings',
    minutes:'minutes', sampleCount:'samples', sampleHours:'hour_buckets',
    indexedCoverageMs:'camera_milliseconds', indexedGapsMs:'camera_milliseconds', mediaCoverageMs:'camera_milliseconds', mediaGapsMs:'camera_milliseconds',
    recordingSegments:'segments', confirmedSegments:'segments', missingSegments:'segments', unknownSegments:'segments',
    profileInventory:'profiles', profileChangeEvents:'events', profileUpserts:'events', profileDeletions:'events',
  };
  const visit = (value: unknown, key: string, parent: Record<string, unknown>, field: string, segments: string[]) => {
    if (typeof value === 'number' && Number.isFinite(value) || value === null) {
      // A null is a metric only where a known metric slot (including owner value) exists.
      if (value === null && !units[field] &&
        !['value','count','total','point','lower','upper','candidateMae','windowFlow','flow','male','female','recordCount','supported'].includes(field) &&
        !key.startsWith('siteFacts.sources.')) return;
      let unit: string | null = units[field] ?? null;
      let timezone = reportTimezone;
      let source: unknown = null, version: unknown = null, watermark: unknown = null;
      let calculatedAt: unknown = null, dataThrough: unknown = null, completeness: unknown = null, capturedAt: unknown = null;
      let estimationMethod: unknown = null, metricScope: unknown = null, metricInterval: unknown = interval;
      const evidenceRef = '/template/' + segments.map(name => name.replace(/~/g, '~0').replace(/\//g, '~1')).join('/');
      let sourceEvidenceRef: string | null = null;
      let observedAt: unknown = null, quality: unknown = null, reportEvidenceContract: unknown = null;
      let reportIncidentContract: unknown = null, operatorFactContract: unknown = null;
      let forecastSourceRevision: unknown = null, forecastSourceWatermark: unknown = null;
      let fact: Record<string, unknown> | null = null;
      if (key.startsWith('operatorFacts.') && field === 'value') fact = parent;
      if (key === 'kpis.totalEntries' || key === 'kpis.mallPeopleEstimate') {
        const boundary = record(boundaries[0]) ? boundaries[0] : {};
        const name = key === 'kpis.totalEntries' ? 'dayEntries' : 'mallEstimate';
        fact = record(boundary[name]) && boundary[name].value === value ? boundary[name] : null;
        if (fact) sourceEvidenceRef = '/template/operatorFacts/boundaries/0/' + name;
      }
      if (fact && record(fact.provenance)) {
        const provenance = fact.provenance;
        source = 'analytics.operator_facts.current';
        operatorFactContract = {responseVersion:provenance.responseVersion ?? null, contractVersion:provenance.contractVersion ?? null};
        // The response envelope version is distinct from the retained source method version.
        version = record(provenance.source) ? provenance.source.methodVersion ?? null : null;
        unit = text(provenance.unit) ? provenance.unit : null;
        if (ianaTimezone(fact.timezone)) timezone = fact.timezone;
        metricScope = record(provenance.scope) ? { tenantId, ...provenance.scope } : null; observedAt = fact.observedAt; quality = provenance.quality;
        estimationMethod = { calculation: provenance.calculation,
          ...(record(provenance.source) ? provenance.source : {}) };
        const reporting = record(facts.reportingTime) ? facts.reportingTime : {};
        metricInterval = /dayEntries|dayExits|totalEntries/.test(key)
          ? { from: reporting.startInclusive ?? null, to: reporting.endExclusive ?? null,
              bounds:'[from,to)', businessDate:fact.businessDate ?? null }
          : { basis:'current_owner_observation', observedAt:fact.observedAt ?? null, from:null, to:null };
        sourceEvidenceRef ??= evidenceRef.replace(/\/value$/, '/provenance');
      } else if (segments[0] === 'siteFacts' && segments[1] === 'sources' && segments[3] === 'metrics') {
        const name = segments[2]; const owner = record(siteSources[name]) ? siteSources[name] : {};
        source = owner.source ?? null; dataThrough = owner.dataThrough ?? null; capturedAt = owner.capturedAt ?? null;
        completeness = owner.completeness ?? null; estimationMethod = owner.basis ?? null;
        metricScope = owner.attribution === 'tenant_wide' ? { tenantId, attribution:'tenant_wide' } : siteFacts.scope ?? null;
        metricInterval = ['watchlistProfiles','lprPolicies'].includes(name)
          ? {basis:'current_tenant_inventory', from:null, to:null, capturedAt}
          : name === 'systemHealth' ? {basis:'current_camera_status_snapshot', from:null, to:null, capturedAt}
          : text(owner.timeBasis) ? { ...interval, timeBasis:owner.timeBasis }
          : {basis:'source_time_basis_unavailable', from:null, to:null};
        sourceEvidenceRef = '/template/' + segments.slice(0,3).map(name => name.replace(/~/g, '~0').replace(/\//g, '~1')).join('/');
      } else if (/^alerts\.(total|byCategory|byType|byZone|byFloor)($|\.)|^alertTotals\.|^topAlertCategory\.count$|^floorPerformance\.\d+\.alertCount$|^incidentFacts\.(hourly|daily)\.\d+\.(incidentCount|detectionCount)$/.test(key)) {
        source = incidentSnapshot.source ?? null;
        version = incidentSnapshot.sourceContractVersion ?? null;
        reportIncidentContract = text(incidentSnapshot.schemaVersion) ? incidentSnapshot.schemaVersion : null;
        const cursor = record(incident.journalCursor) ? incident.journalCursor : {};
        watermark = cursor.throughRevision ?? null;
        calculatedAt = utcInstant(incident.generatedAt) ? incident.generatedAt : null;
        capturedAt = incidentSnapshot.capturedAt ?? null;
        completeness = incident.completeness ?? null; unit = 'incidents';
        metricScope = incidentSnapshot.scope ?? null;
        estimationMethod = incident.timeBasis === 'detection_event_time' ? 'grouped_incidents_by_detection_event_time' : null;
        sourceEvidenceRef = Object.keys(incidentSnapshot).length ? '/template/incidentFacts/reportSnapshot' : null;
        if (segments[0] === 'incidentFacts') {
          unit = field === 'detectionCount' ? 'detections' : 'incidents';
          timezone = ianaTimezone(incident.timezone) ? incident.timezone : ianaTimezone(incidentSnapshot.timezone) ? incidentSnapshot.timezone : null;
          const validBounds = typeof parent.from === 'number' && typeof parent.to === 'number' && parent.to > parent.from &&
            Number.isFinite(new Date(parent.from).getTime()) && Number.isFinite(new Date(parent.to).getTime());
          metricInterval = {from:validBounds ? new Date(parent.from as number).toISOString() : null,
            to:validBounds ? new Date(parent.to as number).toISOString() : null, bounds:'[from,to)',
            bucketPeriod:segments[1], selectionInterval:interval, timeBasis:incident.timeBasis ?? null};
          estimationMethod = incident.timeBasis === 'detection_event_time'
            ? field === 'detectionCount' ? 'detection_event_count_in_event_time_bucket' : 'distinct_incident_ids_in_event_time_bucket' : null;
        }
      } else if (key.startsWith('forecast.')) {
        const owner = record(forecast.scope) ? forecast.scope : {};
        source = 'reports.daily_detection_forecast';
        version = record(forecast.method) ? forecast.method.version ?? null : null;
        forecastSourceRevision = owner.sourceRevision ?? null; forecastSourceWatermark = owner.watermark ?? null;
        if (ianaTimezone(owner.timezone)) timezone = owner.timezone;
        unit = text(owner.unit) ? owner.unit : null; capturedAt = owner.capturedAt ?? null;
        completeness = forecast.completeness ?? null; metricScope = {siteId:owner.siteId ?? null};
        estimationMethod = forecast.method ?? null;
        metricInterval = text(parent.day) ? {day:parent.day, timezone:owner.timezone ?? null}
          : {basis:'held_out_forecast_evaluation', from:null, to:null};
        sourceEvidenceRef = record(forecast.scope) ? '/template/forecast/scope' : null;
      } else if (segments[0] === 'evidence') {
        source = 'reports.report_evidence';
        // This is the Reports evidence envelope contract, not an upstream owner version.
        reportEvidenceContract = text(evidence.schemaVersion) ? evidence.schemaVersion : null;
        sourceEvidenceRef = segments[1] === 'sources'
          ? '/template/evidence/sources/' + segments[2] : '/template/evidence/coverage';
        if (['supported','partial','unavailable'].includes(field)) { unit = 'claims'; estimationMethod = field + '_report_claim_count'; }
        // recordCount combines unlike source items; its unit is not established by that label.
      } else {
        if (/^analytics\.(hourlyFootfall|footfall|hotColdZones|conversionFunnel|topConversionStore|avgCaptureRate)|^topEntryLocation\.|^zonePerformanceRows\./.test(key)) {
          source = 'reports.window_scoped_analytics';
          if (field === 'count') unit = 'crossings';
        } else if (/^timeAnalysis\.|^floorPerformance\.|^analytics\.(perimeters|occupancyCurve)/.test(key)) {
          source = 'reports.window_scoped_occupancy';
          if (field === 'count' || ['morning','afternoon','evening'].includes(field)) unit = 'people';
        }
        if (/^kpis\.camera|^cameraHealthBreakdown\./.test(key)) {
          const health = record(siteSources.systemHealth) ? siteSources.systemHealth : {};
          source = health.source ?? null; dataThrough = health.dataThrough ?? null; capturedAt = health.capturedAt ?? null;
          metricInterval = {basis:'current_camera_status_snapshot', from:null, to:null, capturedAt};
          estimationMethod = health.basis ?? null; metricScope = siteFacts.scope ?? null;
          sourceEvidenceRef = record(siteSources.systemHealth) ? '/template/siteFacts/sources/systemHealth' : null;
          if (field === 'online' || field === 'offline') unit = 'cameras';
        }
      }
      const unsupported: Record<string, string> = {};
      for (const [name, entry] of Object.entries({unit, authorizedScope, timezone, source, version, watermark,
        calculatedAt, dataThrough, completeness, estimationMethod, metricScope, sourceEvidenceRef})) {
        if (entry === null || entry === undefined) unsupported[name] = name === 'unit'
          ? 'Reports has no verified unit/semantics for this metric.'
          : 'The retained source contract does not establish ' + name + ' for this metric.';
      }
      if (!interval.from || !interval.to) unsupported.reportInterval = 'The frozen report does not establish both report interval bounds.';
      if (record(metricInterval) && !metricInterval.day && (!metricInterval.from || !metricInterval.to))
        unsupported.interval = 'This source does not establish a historical coverage interval for this metric.';
      if (value === null) unsupported.value = text(parent.reason) ? parent.reason : 'Metric value unavailable.';
      audit[key] = {metricKey:key, value, unit, authorizedScope, metricScope, interval:metricInterval, reportInterval:interval, timezone,
        owner:{source, version, watermark}, calculatedAt, dataThrough, capturedAt, completeness, estimationMethod,
        evidenceRef, sourceEvidenceRef, ...(reportEvidenceContract !== null ? {reportEvidenceContract} : {}),
        ...(reportIncidentContract !== null ? {reportIncidentContract} : {}), ...(operatorFactContract !== null ? {operatorFactContract} : {}),
        ...(forecastSourceRevision !== null || forecastSourceWatermark !== null ? {forecastSourceRevision,forecastSourceWatermark} : {}),
        ...(observedAt !== null ? {observedAt, quality} : {}), unsupported};
      return;
    }
    if (Array.isArray(value)) value.forEach((item, index) => visit(item, key + '.' + index, {}, String(index), [...segments, String(index)]));
    else if (record(value)) for (const [name, child] of Object.entries(value)) {
      if (/^(?:.*Id|.*Ids|.*Version|.*Revision|.*At|from|to|ts|revision|version|cursor|timestamp|bucketStart|horizon|rank)$/.test(name) ||
        ['provenance','sourceAudit','reportSnapshot','journalCursor','reportingTime','scope','method','completeness','calibration','heldOutCoverage'].includes(name)) continue;
      if (key === 'forecast' && !['forecast','quality'].includes(name)) continue;
      if (key === 'forecast.quality' && name !== 'candidateMae') continue;
      visit(child, key + '.' + name, value, name, [...segments, name]);
    }
  };
  for (const name of ['kpis','demographics','timeAnalysis','floorPerformance','alerts','analytics','dataQuality',
    'topAlertCategory','topEntryLocation','alertTotals','cameraHealthBreakdown','zonePerformanceRows','operatorFacts','siteFacts','forecast']) {
    if (name === 'siteFacts') {
      for (const [sourceName, source] of Object.entries(siteSources)) if (record(source) && record(source.metrics))
        visit(source.metrics, 'siteFacts.sources.' + sourceName + '.metrics', source, 'metrics', ['siteFacts','sources',sourceName,'metrics']);
    } else if (template[name] !== undefined) visit(template[name], name, template, name, [name]);
  }
  // Only these evidence quantities are rendered; IDs and other coverage bookkeeping are not metrics.
  if (Array.isArray(evidence.sources)) evidence.sources.forEach((item, index) => {
    if (record(item) && item.recordCount !== undefined) visit(item.recordCount,
      'evidence.sources.' + index + '.recordCount', item, 'recordCount', ['evidence','sources',String(index),'recordCount']);
  });
  if (record(evidence.coverage)) for (const name of ['supported','partial','unavailable']) {
    if (evidence.coverage[name] !== undefined) visit(evidence.coverage[name],
      'evidence.coverage.' + name, evidence.coverage, name, ['evidence','coverage',name]);
  }
  // The HTML history table renders both bucket quantities; bounds come from owner buckets.
  for (const period of ['hourly','daily']) if (Array.isArray(incident[period])) incident[period].forEach((row, index) => {
    if (record(row)) for (const name of ['incidentCount','detectionCount']) if (row[name] !== undefined) visit(row[name],
      'incidentFacts.' + period + '.' + index + '.' + name, row, name, ['incidentFacts',period,String(index),name]);
  });
  return audit;
}
