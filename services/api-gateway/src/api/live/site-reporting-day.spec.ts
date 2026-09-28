import { siteReportingDayStart } from './site-reporting-day';

describe('siteReportingDayStart', () => {
  it('uses the configured site timezone and business-day boundary', () => {
    const now = Date.parse('2026-09-28T06:59:00.000Z');
    expect(siteReportingDayStart(now, 'Asia/Kolkata', '07:00')).toBe(
      Date.parse('2026-09-28T01:30:00.000Z'),
    );
  });

  it('moves to the previous local date before the configured boundary', () => {
    const now = Date.parse('2026-09-28T00:00:00.000Z');
    expect(siteReportingDayStart(now, 'Asia/Kolkata', '07:00')).toBe(
      Date.parse('2026-09-27T01:30:00.000Z'),
    );
  });

  it('returns no boundary for an invalid timezone or business-day value', () => {
    expect(siteReportingDayStart(Date.now(), 'not-a-timezone')).toBeNull();
    expect(siteReportingDayStart(Date.now(), 'UTC', '25:00')).toBeNull();
  });
});
