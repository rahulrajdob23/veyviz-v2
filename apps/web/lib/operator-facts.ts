export type OperatorFactStatus = 'available' | 'unavailable';

export type OperatorFact = {
  responseVersion: 'operator.fact.v1';
  contractVersion: 2;
  tenantId: string;
  metric: 'mall_occupancy_estimate' | 'area_people_count' | 'entry_crossings' | 'exit_crossings';
  unit: 'people' | 'crossings';
  calculation: 'direct_reading' | 'entry_exit_balance';
  scope: {
    kind: 'mall' | 'site' | 'floor' | 'named_area' | 'boundary';
    id: string;
    label: string;
  };
  status: OperatorFactStatus;
  value: number | null;
  observedAt: string | null;
  businessDate: string | null;
  timezone: string | null;
  timePolicyVersion: number | null;
  quality: {
    state: 'good' | 'stale' | 'incomplete' | 'unknown';
    inputCoverage?: number;
    reason?: string;
  };
  source: {
    perimeterOrBoundaryIds: string[];
    methodVersion: string;
    exactness: 'direct_observation' | 'exact_post_cutover' | 'sampled_legacy';
  } | null;
  reason?: string;
};

export type OperatorSiteFacts = {
  responseVersion: 'operator.site-facts.v1';
  tenantId: string;
  siteId: string;
  siteLabel: string;
  reportingTime:
    | {
        status: 'available';
        ianaTimezone: string;
        businessDayStartsAt: string;
        window: {
          businessDate: string;
          startInclusive: string;
          endExclusive: string;
          timezone: string;
          timePolicyVersion: number;
        };
      }
    | {
        status: 'unavailable';
        ianaTimezone: null;
        businessDayStartsAt: null;
        window: null;
        reason: string;
      };
  areas: OperatorFact[];
  boundaries: Array<{
    boundarySetId: string;
    label: string;
    latestActivity: { entries: OperatorFact; exits: OperatorFact };
    businessDayTotals: { entries: OperatorFact; exits: OperatorFact };
    mallOccupancyEstimate: OperatorFact;
  }>;
};

export class OperatorFactsResponseError extends Error {
  constructor(message = 'The verified people-count response was not usable.') {
    super(message);
    this.name = 'OperatorFactsResponseError';
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const isNonEmpty = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const isUtcInstant = (value: unknown): value is string =>
  isNonEmpty(value) && Number.isFinite(Date.parse(value));

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isIanaTimezone = (value: unknown): value is string => {
  if (!isNonEmpty(value) || /^[+-]/.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value }).format(0);
    return true;
  } catch {
    return false;
  }
};

function parseFact(value: unknown): OperatorFact {
  if (!isObject(value)) throw new OperatorFactsResponseError();
  const metric = value.metric;
  const status = value.status;
  const scope = value.scope;
  const quality = value.quality;
  const source = value.source;
  const expectedUnit =
    metric === 'entry_crossings' || metric === 'exit_crossings' ? 'crossings' : 'people';
  const expectedCalculation =
    metric === 'mall_occupancy_estimate' ? 'entry_exit_balance' : 'direct_reading';
  if (
    value.responseVersion !== 'operator.fact.v1' ||
    value.contractVersion !== 2 ||
    !isNonEmpty(value.tenantId) ||
    !['mall_occupancy_estimate', 'area_people_count', 'entry_crossings', 'exit_crossings'].includes(
      String(metric),
    ) ||
    value.unit !== expectedUnit ||
    value.calculation !== expectedCalculation ||
    !isObject(scope) ||
    !['mall', 'site', 'floor', 'named_area', 'boundary'].includes(String(scope.kind)) ||
    !isNonEmpty(scope.id) ||
    !isNonEmpty(scope.label) ||
    !isObject(quality) ||
    !['good', 'stale', 'incomplete', 'unknown'].includes(String(quality.state)) ||
    !['available', 'unavailable'].includes(String(status))
  ) {
    throw new OperatorFactsResponseError();
  }

  if (status === 'available') {
    const directWithoutReporting =
      metric === 'area_people_count' &&
      value.businessDate === null &&
      value.timezone === null &&
      value.timePolicyVersion === null;
    if (
      !isCount(value.value) ||
      !isUtcInstant(value.observedAt) ||
      (!directWithoutReporting &&
        (!isNonEmpty(value.businessDate) ||
          !isIanaTimezone(value.timezone) ||
          !Number.isSafeInteger(value.timePolicyVersion) ||
          Number(value.timePolicyVersion) < 1)) ||
      !isObject(source) ||
      !Array.isArray(source.perimeterOrBoundaryIds) ||
      source.perimeterOrBoundaryIds.length < 1 ||
      source.perimeterOrBoundaryIds.some((id) => !isNonEmpty(id)) ||
      !isNonEmpty(source.methodVersion) ||
      !['direct_observation', 'exact_post_cutover', 'sampled_legacy'].includes(
        String(source.exactness),
      ) ||
      quality.state === 'unknown'
    ) {
      throw new OperatorFactsResponseError();
    }
  } else if (
    value.value !== null ||
    !isNonEmpty(value.reason) ||
    quality.state === 'good' ||
    (source !== null && !isObject(source)) ||
    (value.observedAt !== null && !isUtcInstant(value.observedAt)) ||
    (value.timezone !== null && !isIanaTimezone(value.timezone))
  ) {
    throw new OperatorFactsResponseError();
  }

  return value as unknown as OperatorFact;
}

function parsePair(
  value: unknown,
  expectedEntries: OperatorFact['metric'],
  expectedExits: OperatorFact['metric'],
) {
  if (!isObject(value)) throw new OperatorFactsResponseError();
  const entries = parseFact(value.entries);
  const exits = parseFact(value.exits);
  if (entries.metric !== expectedEntries || exits.metric !== expectedExits) {
    throw new OperatorFactsResponseError();
  }
  return { entries, exits };
}

export function parseOperatorSiteFacts(input: unknown): OperatorSiteFacts {
  const raw = isObject(input) && isObject(input.data) ? input.data : input;
  if (
    !isObject(raw) ||
    raw.responseVersion !== 'operator.site-facts.v1' ||
    !isNonEmpty(raw.tenantId) ||
    !isNonEmpty(raw.siteId) ||
    !isNonEmpty(raw.siteLabel) ||
    !Array.isArray(raw.areas) ||
    !Array.isArray(raw.boundaries) ||
    !isObject(raw.reportingTime)
  ) {
    throw new OperatorFactsResponseError();
  }

  const reportingTime = raw.reportingTime;
  if (reportingTime.status === 'available') {
    if (
      !isIanaTimezone(reportingTime.ianaTimezone) ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(reportingTime.businessDayStartsAt)) ||
      !isObject(reportingTime.window) ||
      !isNonEmpty(reportingTime.window.businessDate) ||
      !isUtcInstant(reportingTime.window.startInclusive) ||
      !isUtcInstant(reportingTime.window.endExclusive) ||
      reportingTime.window.timezone !== reportingTime.ianaTimezone ||
      !Number.isSafeInteger(reportingTime.window.timePolicyVersion) ||
      Number(reportingTime.window.timePolicyVersion) < 1
    ) {
      throw new OperatorFactsResponseError();
    }
  } else if (
    reportingTime.status !== 'unavailable' ||
    reportingTime.ianaTimezone !== null ||
    reportingTime.businessDayStartsAt !== null ||
    reportingTime.window !== null ||
    !isNonEmpty(reportingTime.reason)
  ) {
    throw new OperatorFactsResponseError();
  }

  const areas = raw.areas.map(parseFact);
  if (
    areas.some(
      (fact) =>
        fact.tenantId !== raw.tenantId ||
        fact.metric !== 'area_people_count' ||
        fact.scope.kind !== 'named_area',
    )
  ) {
    throw new OperatorFactsResponseError();
  }
  const boundaries = raw.boundaries.map((boundary) => {
    if (!isObject(boundary) || !isNonEmpty(boundary.boundarySetId) || !isNonEmpty(boundary.label)) {
      throw new OperatorFactsResponseError();
    }
    const latestActivity = parsePair(boundary.latestActivity, 'entry_crossings', 'exit_crossings');
    const businessDayTotals = parsePair(
      boundary.businessDayTotals,
      'entry_crossings',
      'exit_crossings',
    );
    const mallOccupancyEstimate = parseFact(boundary.mallOccupancyEstimate);
    const scopedFacts = [
      latestActivity.entries,
      latestActivity.exits,
      businessDayTotals.entries,
      businessDayTotals.exits,
    ];
    if (
      scopedFacts.some(
        (fact) =>
          fact.tenantId !== raw.tenantId ||
          fact.scope.kind !== 'boundary' ||
          fact.scope.id !== boundary.boundarySetId,
      ) ||
      mallOccupancyEstimate.tenantId !== raw.tenantId ||
      mallOccupancyEstimate.metric !== 'mall_occupancy_estimate' ||
      !['mall', 'site', 'floor', 'named_area'].includes(mallOccupancyEstimate.scope.kind) ||
      (mallOccupancyEstimate.scope.kind === 'site' && mallOccupancyEstimate.scope.id !== raw.siteId)
    ) {
      throw new OperatorFactsResponseError();
    }
    return {
      boundarySetId: boundary.boundarySetId,
      label: boundary.label,
      latestActivity,
      businessDayTotals,
      mallOccupancyEstimate,
    };
  });

  return {
    responseVersion: 'operator.site-facts.v1',
    tenantId: raw.tenantId,
    siteId: raw.siteId,
    siteLabel: raw.siteLabel,
    reportingTime: reportingTime as OperatorSiteFacts['reportingTime'],
    areas,
    boundaries,
  };
}

export function factDisplayValue(fact: OperatorFact): number | null {
  return fact.status === 'available' ? fact.value : null;
}

export function reasonKey(reason: string | undefined): string {
  const safeReasons = new Set([
    'site_time_policy_missing',
    'direct_reading_missing',
    'direct_reading_stale',
    'direct_store_unavailable',
    'crossing_coverage_missing',
    'crossing_window_incomplete',
    'exterior_configuration_missing',
    'exterior_coverage_unconfirmed',
    'exterior_overlap_unconfirmed',
    'opening_baseline_missing',
  ]);
  return reason && safeReasons.has(reason) ? reason : 'unavailable';
}

export function operatorFactsRequestPath(siteId: string): string {
  const params = new URLSearchParams({ siteId });
  return `/web-api/analytics/operator-facts?${params.toString()}`;
}
