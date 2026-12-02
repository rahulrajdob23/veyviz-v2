type ForecastSource = {
  timezone: string;
  sourceRevision: string;
  watermark: string;
  capturedAt: string;
};

type DailyForecastHistory = {
  completeness?: {
    status: 'complete' | 'partial';
    fromDay: string;
    throughDay: string;
    sourceRevision: string;
    watermark: string;
  };
  days: Array<{ day: string; count: number | null; sourceRevision: string }>;
};

type DetectionScope = ForecastSource & {
  metric: 'daily_detection_count';
  unit: 'detections';
  siteId: string;
};

export type DailyDetectionForecastInput = DetectionScope & Omit<DailyForecastHistory, 'days'> & {
  days: Array<{ day: string; count: number; sourceRevision: string }>;
};

const BUSINESS_UNITS = {
  daily_customer_entries: 'entries',
  daily_site_peak_occupancy_estimate: 'people',
  daily_area_peak_occupancy: 'people',
  daily_area_entries: 'entries',
  daily_queue_peak_depth: 'people',
} as const;

export type BusinessForecastMetric = keyof typeof BUSINESS_UNITS;
export type BusinessForecastScope = {
  tenantId: string;
  siteId: string;
  cameraIds: readonly string[];
  timezone: string;
  configurationRevision: string;
  areaId?: string;
  bindingId?: string;
  /** A recurring local clock hour selected by the owner. Omit for a whole-day series. */
  localHour?: number;
} & {
  [Metric in BusinessForecastMetric]: { metric: Metric; unit: typeof BUSINESS_UNITS[Metric] }
}[BusinessForecastMetric];

export type BusinessForecastHistory = {
  scope: BusinessForecastScope;
  source: ForecastSource;
} & DailyForecastHistory;

const METHOD = {
  version: 'daily-detection-weekday-mean-v2',
  candidate: 'weekday_past_mean',
  baselines: ['lag7', 'trailing7_mean'],
  historyDays: 84,
  trainingDays: 56,
  heldOutOrigins: [56, 63, 70, 77],
  horizonDays: 7,
  intervalMethod: 'training_empirical_absolute_error',
  intervalLevel: 0.9,
  intervalLabel: 'Empirical range; coverage is not guaranteed',
  minimumCalibrationErrors: 20,
} as const;

type HorizonError = {
  horizon: number;
  candidateMae: number;
  signedBias: number;
  lag7Mae: number;
  trailing7MeanMae: number;
};
type Band = { horizon: number; sampleCount: number; rank: number; radius: number };
type DailyForecast<Scope, Version extends string> = {
  status: 'available' | 'unavailable';
  reason?: string;
  method: Omit<typeof METHOD, 'version'> & { version: Version };
  scope: Scope;
  completeness?: DailyForecastHistory['completeness'];
  trainingRange?: { fromDay: string; throughDay: string };
  calibration: Band[];
  quality: {
    accepted: boolean;
    candidateMae: number | null;
    signedBias: number | null;
    lag7Mae: number | null;
    trailing7MeanMae: number | null;
    demonstratedGain: boolean;
    perHorizon: HorizonError[];
  };
  heldOutCoverage: Array<{ horizon: number; covered: number; total: number }>;
  forecast: Array<{ horizon: number; day: string; point: number; lower: number; upper: number }>;
};
export type DailyDetectionForecast = DailyForecast<
  DetectionScope, 'daily-detection-weekday-mean-v1' | typeof METHOD.version
>;
export type BusinessForecast = DailyForecast<
  BusinessForecastScope & ForecastSource, 'daily-business-weekday-mean-v1'
> & {
  history?: Array<{ day: string; value: number }>;
};

/** Frozen run evidence must never retain references to mutable owner input. */
function freeze<T>(input: T): T {
  if (input && typeof input === 'object') {
    for (const value of Object.values(input)) freeze(value);
    Object.freeze(input);
  }
  return input;
}
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

export function empiricalAbsoluteErrorBand(errors: number[], level = 0.9) {
  const finite = errors
    .filter((error) => Number.isFinite(error) && error >= 0)
    .sort((a, b) => a - b);
  if (finite.length < METHOD.minimumCalibrationErrors || !(level > 0 && level <= 1)) return null;
  const rank = Math.ceil(level * (finite.length + 1));
  return rank <= finite.length
    ? { sampleCount: finite.length, rank, radius: finite[rank - 1] }
    : null;
}

function validDay(day: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(Date.parse(`${day}T00:00:00.000Z`)) &&
    new Date(`${day}T00:00:00.000Z`).toISOString().slice(0, 10) === day
  );
}
/** Calendar arithmetic, never 24-hour arithmetic on local timestamps. */
function addDays(day: string, delta: number) {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}
function localDay(instant: string, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    calendar: 'iso8601',
    numberingSystem: 'latn',
  }).formatToParts(new Date(instant));
  const part = (type: string) => parts.find((item) => item.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
function predictions(values: number[], origin: number, horizon: number) {
  const target = origin + horizon - 1;
  const sameWeekday: number[] = [];
  for (let index = target % 7; index < origin; index += 7) sameWeekday.push(values[index]);
  return {
    candidate: mean(sameWeekday),
    lag7: values[target - 7],
    trailing7: mean(values.slice(origin - 7, origin)),
  };
}

/** The detection owner certifies omitted days as zero over a complete scope. */
export function buildDailyDetectionForecast(input: DailyDetectionForecastInput): DailyDetectionForecast {
  const { metric, unit, siteId, timezone, sourceRevision, watermark, capturedAt } = input;
  return buildDailyForecast(
    { metric, unit, siteId, timezone, sourceRevision, watermark, capturedAt },
    input, METHOD.version, false, true,
    metric !== 'daily_detection_count' || unit !== 'detections' ? 'unsupported_metric' : undefined,
  );
}

/** Forecasts use certified owner buckets. Sparse chart points cannot stand in for this history. */
export function buildDailyBusinessForecast(input: {
  scope: BusinessForecastScope;
  capturedAt: string;
  history?: BusinessForecastHistory;
}): BusinessForecast {
  const { scope, history, capturedAt } = input;
  const source = history?.source;
  const forecastScope = {
    ...scope,
    cameraIds: [...scope.cameraIds],
    capturedAt,
    sourceRevision: source?.sourceRevision ?? '',
    watermark: source?.watermark ?? '',
  };
  const scopedMetrics = ['daily_area_peak_occupancy', 'daily_area_entries', 'daily_queue_peak_depth'];
  const requiresArea = scopedMetrics.includes(scope.metric);
  let refusal: string | undefined;
  if (!Object.prototype.hasOwnProperty.call(BUSINESS_UNITS, scope.metric) || BUSINESS_UNITS[scope.metric] !== scope.unit) {
    refusal = 'unsupported_metric';
  } else if (
    !scope.tenantId.trim() || scope.siteId === 'all' || !scope.configurationRevision.trim() ||
    !scope.cameraIds.length || scope.cameraIds.some(id => !id.trim()) ||
    new Set(scope.cameraIds).size !== scope.cameraIds.length ||
    (requiresArea ? !scope.areaId?.trim() || !scope.bindingId?.trim() : Boolean(scope.areaId || scope.bindingId)) ||
    (scope.localHour !== undefined &&
      (!Number.isInteger(scope.localHour) || scope.localHour < 0 || scope.localHour >= 24))
  ) {
    refusal = 'history_scope_mismatch';
  } else if (!history) {
    refusal = 'history_owner_unavailable';
  } else {
    const actual = history.scope;
    if (
      actual.tenantId !== scope.tenantId || actual.siteId !== scope.siteId ||
      actual.timezone !== scope.timezone || history.source.timezone !== scope.timezone ||
      actual.metric !== scope.metric || actual.unit !== scope.unit ||
      actual.areaId !== scope.areaId || actual.bindingId !== scope.bindingId ||
      actual.localHour !== scope.localHour ||
      JSON.stringify([...actual.cameraIds].sort()) !== JSON.stringify([...scope.cameraIds].sort())
    ) {
      refusal = 'history_scope_mismatch';
    } else if (actual.configurationRevision !== scope.configurationRevision ||
      history.source.capturedAt !== capturedAt) {
      refusal = 'mixed_source_revision';
    }
  }
  return buildDailyForecast(
    forecastScope, history ?? { days: [] }, 'daily-business-weekday-mean-v1', true,
    scope.metric !== 'daily_site_peak_occupancy_estimate', refusal,
  );
}

function buildDailyForecast<Scope extends ForecastSource & { siteId: string }, Version extends string>(
  scope: Scope,
  history: DailyForecastHistory,
  version: Version,
  requiresEveryDay: boolean,
  integerReadings: boolean,
  refusal?: string,
): DailyForecast<Scope, Version> & { history?: Array<{ day: string; value: number }> } {
  const result: DailyForecast<Scope, Version> & { history?: Array<{ day: string; value: number }> } = {
    status: 'unavailable',
    method: { ...METHOD, heldOutOrigins: [...METHOD.heldOutOrigins], baselines: [...METHOD.baselines], version },
    scope,
    completeness: history.completeness ? { ...history.completeness } : undefined,
    calibration: [],
    quality: {
      accepted: false,
      candidateMae: null,
      signedBias: null,
      lag7Mae: null,
      trailing7MeanMae: null,
      demonstratedGain: false,
      perHorizon: [],
    },
    heldOutCoverage: [],
    forecast: [],
  };
  const unavailable = (reason: string) => freeze({ ...result, reason });
  if (refusal) return unavailable(refusal);
  if (
    !scope.siteId?.trim() ||
    !scope.sourceRevision?.trim() ||
    !scope.watermark?.trim() ||
    !Number.isFinite(Date.parse(scope.capturedAt))
  )
    return unavailable('history_authority_missing');
  let today: string;
  try {
    today = localDay(scope.capturedAt, scope.timezone);
  } catch {
    return unavailable('invalid_timezone');
  }
  const coverage = history.completeness;
  if (!coverage || coverage.status !== 'complete') return unavailable('history_incomplete');
  if (coverage.sourceRevision !== scope.sourceRevision || coverage.watermark !== scope.watermark)
    return unavailable('mixed_source_revision');
  if (!validDay(coverage.fromDay) || !validDay(coverage.throughDay))
    return unavailable('invalid_daily_history');
  if (coverage.throughDay >= today) return unavailable('partial_current_day');
  if (addDays(coverage.throughDay, 1) !== today) return unavailable('history_stale');
  const days = Array.from({ length: METHOD.historyDays }, (_, index) =>
    addDays(coverage.fromDay, index),
  );
  if (days[83] !== coverage.throughDay) return unavailable('insufficient_history');
  const counts = new Map<string, number>();
  let previous = '';
  for (const row of history.days) {
    if (row.sourceRevision !== scope.sourceRevision) return unavailable('mixed_source_revision');
    if (row.count === null) return unavailable('history_incomplete');
    if (
      !validDay(row.day) ||
      row.day <= previous ||
      row.day < days[0] ||
      row.day > days[83] ||
      !Number.isFinite(row.count) ||
      row.count > Number.MAX_SAFE_INTEGER ||
      (integerReadings && !Number.isSafeInteger(row.count)) ||
      row.count < 0
    )
      return unavailable('invalid_daily_history');
    counts.set(row.day, row.count);
    previous = row.day;
  }
  if (requiresEveryDay && counts.size !== days.length) return unavailable('history_incomplete');
  // The detection owner certifies sparse days. Business facts require explicit rows.
  const values = days.map((day) => counts.get(day) ?? 0);
  if (requiresEveryDay) result.history = days.map((day, index) => ({ day, value: values[index] }));
  result.trainingRange = { fromDay: days[0], throughDay: days[55] };
  for (let horizon = 1; horizon <= 7; horizon++) {
    const errors: number[] = [];
    for (let origin = 7; origin + horizon - 1 < 56; origin++)
      errors.push(
        Math.abs(predictions(values, origin, horizon).candidate - values[origin + horizon - 1]),
      );
    const band = empiricalAbsoluteErrorBand(errors);
    if (!band) return unavailable('calibration_insufficient');
    result.calibration.push({ horizon, ...band });
  }
  const candidateErrors: number[] = [],
    lag7Errors: number[] = [],
    trailing7Errors: number[] = [];
  for (let horizon = 1; horizon <= 7; horizon++) {
    const candidate: number[] = [],
      lag7: number[] = [],
      trailing7: number[] = [];
    let covered = 0;
    for (const origin of METHOD.heldOutOrigins) {
      const prediction = predictions(values, origin, horizon),
        actual = values[origin + horizon - 1];
      candidate.push(prediction.candidate - actual);
      lag7.push(prediction.lag7 - actual);
      trailing7.push(prediction.trailing7 - actual);
      if (Math.abs(prediction.candidate - actual) <= result.calibration[horizon - 1].radius)
        covered++;
    }
    candidateErrors.push(...candidate);
    lag7Errors.push(...lag7);
    trailing7Errors.push(...trailing7);
    result.quality.perHorizon.push({
      horizon,
      candidateMae: mean(candidate.map(Math.abs)),
      signedBias: mean(candidate),
      lag7Mae: mean(lag7.map(Math.abs)),
      trailing7MeanMae: mean(trailing7.map(Math.abs)),
    });
    result.heldOutCoverage.push({ horizon, covered, total: 4 });
  }
  const candidateMae = mean(candidateErrors.map(Math.abs)),
    lag7Mae = mean(lag7Errors.map(Math.abs)),
    trailing7MeanMae = mean(trailing7Errors.map(Math.abs));
  const pointBacktestAccepted = candidateMae <= lag7Mae && candidateMae <= trailing7MeanMae;
  // A range that misses every held-out observation has no observed support at that horizon.
  const hasCoverageAtEveryHorizon = result.heldOutCoverage.every(({ covered }) => covered > 0);
  Object.assign(result.quality, {
    accepted: pointBacktestAccepted && hasCoverageAtEveryHorizon,
    candidateMae,
    lag7Mae,
    trailing7MeanMae,
    signedBias: mean(candidateErrors),
    demonstratedGain: candidateMae < lag7Mae && candidateMae < trailing7MeanMae,
  });
  if (!pointBacktestAccepted) return unavailable('backtest_not_accepted');
  if (!hasCoverageAtEveryHorizon) return unavailable('held_out_coverage_failed');
  result.status = 'available';
  for (let horizon = 1; horizon <= 7; horizon++) {
    const point = predictions(values, 84, horizon).candidate,
      radius = result.calibration[horizon - 1].radius;
    result.forecast.push({
      horizon,
      day: addDays(days[83], horizon),
      point,
      lower: Math.max(0, point - radius),
      upper: point + radius,
    });
  }
  return freeze(result);
}
