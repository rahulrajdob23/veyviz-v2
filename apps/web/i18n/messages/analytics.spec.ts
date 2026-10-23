import {
  ANALYTICS_MESSAGES,
  formatAnalyticsCoverage,
  formatAnalyticsValue,
  getAnalyticsCopy,
} from './analytics';

function keyPaths(value: object, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, nested]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return typeof nested === 'object' && nested !== null ? keyPaths(nested, path) : [path];
  });
}

describe('Analytics people-count copy', () => {
  it('keeps English and Arabic copy structurally identical', () => {
    expect(keyPaths(ANALYTICS_MESSAGES.ar).sort()).toEqual(keyPaths(ANALYTICS_MESSAGES.en).sort());
    expect(getAnalyticsCopy('ar-SA').directReadings.title).toBe('قراءات المناطق المباشرة');
    expect(getAnalyticsCopy('en-GB').directReadings.title).toBe('Direct area readings');
  });

  it('keeps a measured zero distinct from an unavailable reading in both locales', () => {
    expect(formatAnalyticsValue(0, 'en')).toBe('0');
    expect(formatAnalyticsValue(null, 'en')).toBe('Unavailable');
    expect(formatAnalyticsValue(0, 'ar')).toBe('٠');
    expect(formatAnalyticsValue(undefined, 'ar')).toBe('غير متاح');
  });

  it('describes coverage without summing readings across areas', () => {
    expect(
      formatAnalyticsCoverage(
        2,
        5,
        'en',
        ANALYTICS_MESSAGES.en.directReadings.availableOfConfigured,
      ),
    ).toBe('2 of 5 current');
    expect(ANALYTICS_MESSAGES.en.directReadings.coverage.toLowerCase()).toContain('never a sum');
    expect(ANALYTICS_MESSAGES.en.leaderboards.labels.direct.toLowerCase()).not.toContain('density');
    expect(ANALYTICS_MESSAGES.en.directory.directReading.toLowerCase()).not.toContain('occupancy');
  });

  it('shows one unavailable state when coverage is incomplete', () => {
    expect(
      formatAnalyticsCoverage(
        null,
        null,
        'en',
        ANALYTICS_MESSAGES.en.directReadings.availableOfConfigured,
      ),
    ).toBe('Unavailable');
    expect(
      formatAnalyticsCoverage(
        0,
        undefined,
        'ar',
        ANALYTICS_MESSAGES.ar.directReadings.availableOfConfigured,
      ),
    ).toBe('غير متاح');
    expect(
      formatAnalyticsCoverage(
        null,
        5,
        'en',
        ANALYTICS_MESSAGES.en.directReadings.stores,
        ANALYTICS_MESSAGES.en.directReadings.storesUnavailable,
      ),
    ).toBe('Stores: Unavailable');
  });

  it('labels every legacy crossing surface as sampled while keeping direct readings distinct', () => {
    const english = ANALYTICS_MESSAGES.en;
    expect(english.measurementTrust.sampledNotice).toContain('may undercount');
    expect(english.measurementTrust.sampledNotice).toContain('cannot be audited');
    expect(english.leaderboards.labels.flow).toContain('Sampled');
    expect(english.leaderboards.labels.conversion).toBe('Store entry crossings · rolling 24h');
    expect(english.leaderboards.sampledNotice).toContain('rolling 24-hour event sample');
    expect(english.leaderboards.sampledNotice).toContain('not auditable totals');
    expect(english.leaderboards.labels.dwell).toContain('Sampled');
    expect(english.directory.storeEntries).toContain('Sampled');
    expect(english.directory.sampledEntries).toContain('Sampled');
    expect(english.camera.sampledCrossings).toContain('cannot be audited');
    expect(english.directReadings.title).toBe('Direct area readings');
    expect(english.leaderboards.labels.direct).toBe('Direct area reading');
  });

  it('provides the same sampled and unavailable meanings in Arabic', () => {
    const arabic = ANALYTICS_MESSAGES.ar;
    expect(arabic.measurementTrust.sampledNotice).toContain('بالعينة');
    expect(arabic.measurementTrust.rateUnavailable).toBe(
      'تقدير من الإشغال وعمليات الدخول المرصودة بالعينة خلال آخر ٢٤ ساعة؛ وقد يكون أقل من الواقع.',
    );
    expect(arabic.directory.sampledEntries).toContain('بالعينة');
    expect(arabic.camera.sampledCrossings).toContain('بالعينة');
    expect(arabic.measurementTrust.exactDayLabel).not.toBe(
      ANALYTICS_MESSAGES.en.measurementTrust.exactDayLabel,
    );
  });
});
