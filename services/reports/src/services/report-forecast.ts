export type DailyDetectionForecastInput = {
  metric: 'daily_detection_count';
  unit: 'detections';
  siteId: string;
  timezone: string;
  sourceRevision: string;
  watermark: string;
  capturedAt: string;
  completeness?: {
    status: 'complete' | 'partial';
    fromDay: string;
    throughDay: string;
    sourceRevision: string;
    watermark: string;
  };
  days: Array<{ day: string; count: number; sourceRevision: string }>;
};

const METHOD = {
  version: 'daily-detection-weekday-mean-v1',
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
export type DailyDetectionForecast = {
  status: 'available' | 'unavailable';
  reason?: string;
  method: typeof METHOD;
  scope: Pick<
    DailyDetectionForecastInput,
    'metric' | 'unit' | 'siteId' | 'timezone' | 'sourceRevision' | 'watermark' | 'capturedAt'
  >;
  completeness?: DailyDetectionForecastInput['completeness'];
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

/** Pure methodology only. The caller must obtain completeness/revision/watermark
 * from the real history owner before using this output in a report. */
export function buildDailyDetectionForecast(
  input: DailyDetectionForecastInput,
): DailyDetectionForecast {
  const result: DailyDetectionForecast = {
    status: 'unavailable',
    method: JSON.parse(JSON.stringify(METHOD)),
    scope: {
      metric: input.metric,
      unit: input.unit,
      siteId: input.siteId,
      timezone: input.timezone,
      sourceRevision: input.sourceRevision,
      watermark: input.watermark,
      capturedAt: input.capturedAt,
    },
    completeness: input.completeness ? { ...input.completeness } : undefined,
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
  if (input.metric !== 'daily_detection_count' || input.unit !== 'detections')
    return unavailable('unsupported_metric');
  if (
    !input.siteId?.trim() ||
    !input.sourceRevision?.trim() ||
    !input.watermark?.trim() ||
    !Number.isFinite(Date.parse(input.capturedAt))
  )
    return unavailable('history_authority_missing');
  let today: string;
  try {
    today = localDay(input.capturedAt, input.timezone);
  } catch {
    return unavailable('invalid_timezone');
  }
  const coverage = input.completeness;
  if (!coverage || coverage.status !== 'complete') return unavailable('history_incomplete');
  if (coverage.sourceRevision !== input.sourceRevision || coverage.watermark !== input.watermark)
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
  for (const row of input.days) {
    if (row.sourceRevision !== input.sourceRevision) return unavailable('mixed_source_revision');
    if (
      !validDay(row.day) ||
      row.day <= previous ||
      row.day < days[0] ||
      row.day > days[83] ||
      !Number.isSafeInteger(row.count) ||
      row.count < 0
    )
      return unavailable('invalid_daily_history');
    counts.set(row.day, row.count);
    previous = row.day;
  }
  // Missing rows are zero only because the frozen owner asserts COMPLETE coverage.
  const values = days.map((day) => counts.get(day) ?? 0);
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
  const accepted = candidateMae <= lag7Mae && candidateMae <= trailing7MeanMae;
  Object.assign(result.quality, {
    accepted,
    candidateMae,
    lag7Mae,
    trailing7MeanMae,
    signedBias: mean(candidateErrors),
    demonstratedGain: candidateMae < lag7Mae && candidateMae < trailing7MeanMae,
  });
  if (!accepted) return unavailable('backtest_not_accepted');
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
