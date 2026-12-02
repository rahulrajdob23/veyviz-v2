import {
  buildDailyDetectionForecast,
  empiricalAbsoluteErrorBand,
  type DailyDetectionForecastInput,
} from './report-forecast';

function history(values: number[], timezone = 'UTC'): DailyDetectionForecastInput {
  const day = (index: number) => new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10);
  return {
    metric: 'daily_detection_count',
    unit: 'detections',
    siteId: 'isolated-site',
    timezone,
    sourceRevision: 'owner-r1',
    watermark: 'owner-cursor-84',
    capturedAt: '2026-03-26T12:00:00.000Z',
    completeness: {
      status: 'complete',
      fromDay: day(0),
      throughDay: day(83),
      sourceRevision: 'owner-r1',
      watermark: 'owner-cursor-84',
    },
    days: values.map((count, index) => ({ day: day(index), count, sourceRevision: 'owner-r1' })),
  };
}

describe('frozen daily detection forecast methodology', () => {
  it.each([0, 11])('complete constant %s history is a valid degenerate forecast', (count) => {
    const result = buildDailyDetectionForecast(history(Array(84).fill(count)));
    expect(result.status).toBe('available');
    expect(result.forecast.map((point) => [point.point, point.lower, point.upper])).toEqual(
      Array(7).fill([count, count, count]),
    );
    expect(result.quality.candidateMae).toBe(0);
    expect(result.quality.demonstratedGain).toBe(false);
    expect(result.calibration.map((band) => band.sampleCount)).toEqual([
      49, 48, 47, 46, 45, 44, 43,
    ]);
    expect(result.heldOutCoverage).toEqual(
      Array.from({ length: 7 }, (_, index) => ({ horizon: index + 1, covered: 4, total: 4 })),
    );
  });
  it('weekly golden pattern ties lag7 and beats fixed trailing7 mean', () => {
    const result = buildDailyDetectionForecast(
      history(Array.from({ length: 84 }, (_, index) => (index % 7) * 10)),
    );
    expect(result.status).toBe('available');
    expect(result.forecast.map((point) => point.point)).toEqual([0, 10, 20, 30, 40, 50, 60]);
    expect(result.quality.candidateMae).toBe(0);
    expect(result.quality.lag7Mae).toBe(0);
    expect(result.quality.trailing7MeanMae).toBeCloseTo(120 / 7, 10);
    expect(result.quality.demonstratedGain).toBe(false);
    expect(result.method).toMatchObject({
      candidate: 'weekday_past_mean',
      baselines: ['lag7', 'trailing7_mean'],
      trainingDays: 56,
      heldOutOrigins: [56, 63, 70, 77],
      horizonDays: 7,
    });
  });
  it('a step rejects the predeclared candidate instead of choosing the winning baseline', () => {
    const result = buildDailyDetectionForecast(
      history([...Array(56).fill(10), ...Array(28).fill(100)]),
    );
    expect(result.status).toBe('unavailable');
    expect(result.reason).toBe('backtest_not_accepted');
    expect(result.quality.lag7Mae).toBe(22.5);
    expect(result.quality.trailing7MeanMae).toBe(22.5);
    expect(result.quality.candidateMae).toBeCloseTo((90 + 80 + 72 + 720 / 11) / 4, 10);
    expect(result.forecast).toEqual([]);
  });
  it('withholds a forecast when one horizon misses every observed range despite better point errors', () => {
    const counts = Array(84).fill(10);
    [11, 9, 11, 9].forEach((count, week) => {
      counts[56 + week * 7] = count;
    });

    const result = buildDailyDetectionForecast(history(counts));

    expect(result).toMatchObject({
      status: 'unavailable',
      reason: 'held_out_coverage_failed',
      method: { version: 'daily-detection-weekday-mean-v2' },
      quality: { accepted: false, lag7Mae: 0.25 },
      forecast: [],
    });
    expect(result.quality.trailing7MeanMae).toBeCloseTo(0.25);
    expect(result.quality.candidateMae).toBeLessThan(0.25);
    expect(result.heldOutCoverage).toEqual(
      Array.from({ length: 7 }, (_, index) => ({ horizon: index + 1, covered: index === 0 ? 0 : 4, total: 4 })),
    );
  });
  it('noise golden oracle distinguishes weekday mean from lag7 and clamps empirical lower counts', () => {
    const result = buildDailyDetectionForecast(
      history(
        Array.from(
          { length: 84 },
          (_, index) => (index % 7) * 10 + (Math.floor(index / 7) % 2) * 2,
        ),
      ),
    );
    expect(result.status).toBe('available');
    expect(result.forecast.map((point) => point.point)).toEqual([1, 11, 21, 31, 41, 51, 61]);
    expect(result.calibration.map((band) => band.rank)).toEqual([45, 45, 44, 43, 42, 41, 40]);
    result.calibration.forEach((band, index) =>
      expect(band.radius).toBeCloseTo(index < 4 ? 2 : 4 / 3, 10),
    );
    expect(result.forecast[0]).toMatchObject({ point: 1, lower: 0, upper: 3 });
    expect(result.quality.lag7Mae).toBe(2);
    expect(result.quality.demonstratedGain).toBe(true);
  });
  it('heldout mutation cannot change declared method or training-only calibration', () => {
    const original = buildDailyDetectionForecast(history(Array(84).fill(10)));
    const changed = buildDailyDetectionForecast(
      history([...Array(56).fill(10), ...Array.from({ length: 28 }, (_, index) => index * 9)]),
    );
    expect(changed.method).toEqual(original.method);
    expect(changed.calibration).toEqual(original.calibration);
    expect(changed.quality).not.toEqual(original.quality);
  });
  it('uses explicit finite sample rank and refuses sparse calibration', () => {
    expect(empiricalAbsoluteErrorBand(Array.from({ length: 20 }, (_, index) => index + 1))).toEqual(
      { sampleCount: 20, rank: 19, radius: 19 },
    );
    expect(empiricalAbsoluteErrorBand(Array(19).fill(0))).toBeNull();
    expect(empiricalAbsoluteErrorBand(Array(20).fill(0), 1)).toBeNull();
  });
  it('requires fixed revision/watermark/completeness and excludes the partial current calendar day', () => {
    const input = history(Array(84).fill(0));
    expect(buildDailyDetectionForecast({ ...input, days: [...input.days].reverse() }).reason).toBe(
      'invalid_daily_history',
    );
    expect(
      buildDailyDetectionForecast({
        ...input,
        completeness: { ...input.completeness!, status: 'partial' },
      }).reason,
    ).toBe('history_incomplete');
    expect(buildDailyDetectionForecast({ ...input, watermark: '' }).reason).toBe(
      'history_authority_missing',
    );
    expect(
      buildDailyDetectionForecast({ ...input, capturedAt: '2026-03-25T23:59:59.999Z' }).reason,
    ).toBe('partial_current_day');
    expect(
      buildDailyDetectionForecast({
        ...input,
        days: [{ ...input.days[0], sourceRevision: 'other' }, ...input.days.slice(1)],
      }).reason,
    ).toBe('mixed_source_revision');
    expect(
      buildDailyDetectionForecast({ ...input, days: [input.days[0], ...input.days] }).reason,
    ).toBe('invalid_daily_history');
    expect(buildDailyDetectionForecast({ ...input, timezone: 'not/a/timezone' }).reason).toBe(
      'invalid_timezone',
    );
  });
  it('fills absent rows with zero only under complete owner coverage; missing evidence stays unavailable', () => {
    const input = history(Array(84).fill(0));
    expect(buildDailyDetectionForecast({ ...input, days: [] }).status).toBe('available');
    expect(
      buildDailyDetectionForecast({ ...input, days: [], completeness: undefined }).reason,
    ).toBe('history_incomplete');
    expect(
      buildDailyDetectionForecast({
        ...input,
        completeness: { ...input.completeness!, fromDay: '2026-01-02' },
      }).reason,
    ).toBe('insufficient_history');
    expect(
      buildDailyDetectionForecast({
        ...input,
        days: [{ ...input.days[0], count: NaN }, ...input.days.slice(1)],
      }).reason,
    ).toBe('invalid_daily_history');
  });
  it('uses calendar days across DST and returns immutable copied evidence', () => {
    const input = history(Array(84).fill(4), 'America/New_York');
    const result = buildDailyDetectionForecast(input);
    const frozen = JSON.stringify(result);
    expect(result.status).toBe('available');
    expect(result.forecast.map((point) => point.day)).toEqual([
      '2026-03-26',
      '2026-03-27',
      '2026-03-28',
      '2026-03-29',
      '2026-03-30',
      '2026-03-31',
      '2026-04-01',
    ]);
    input.days[0].count = 999;
    input.sourceRevision = 'changed-after-run';
    expect(JSON.stringify(result)).toBe(frozen);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.forecast)).toBe(true);
  });
  it('requires complete local days at the spring boundary and includes the autumn 25-hour day', () => {
    const spring = history(Array(84).fill(4), 'America/New_York');
    expect(
      buildDailyDetectionForecast({ ...spring, capturedAt: '2026-03-26T03:59:59.999Z' }).reason,
    ).toBe('partial_current_day');
    const autumn = history(Array(84).fill(4), 'America/New_York');
    autumn.days = autumn.days.map((row, index) => ({
      ...row,
      day: new Date(Date.UTC(2026, 7, 10 + index)).toISOString().slice(0, 10),
    }));
    autumn.capturedAt = '2026-11-02T12:00:00.000Z';
    autumn.completeness = {
      ...autumn.completeness!,
      fromDay: '2026-08-10',
      throughDay: '2026-11-01',
    };
    const result = buildDailyDetectionForecast(autumn);
    expect(result.status).toBe('available');
    expect(result.forecast[0].day).toBe('2026-11-02');
  });
  it.each([-1, Number.MAX_SAFE_INTEGER + 1])('refuses unsafe daily count %s', (count) => {
    const input = history(Array(84).fill(0));
    input.days[0].count = count;
    expect(buildDailyDetectionForecast(input).reason).toBe('invalid_daily_history');
  });
});
