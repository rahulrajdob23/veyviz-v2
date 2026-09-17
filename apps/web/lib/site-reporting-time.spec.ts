import {
  buildSiteReportingTimeInput,
  isValidBusinessDayStart,
  isValidIanaTimezone,
} from './site-reporting-time';

describe('site reporting time form', () => {
  it('builds the confirmed Asia/Kolkata 07:00 owner payload with optimistic versioning', () => {
    expect(
      buildSiteReportingTimeInput({
        ianaTimezone: ' Asia/Kolkata ',
        businessDayStartsAt: '07:00',
        expectedPolicyVersion: 4,
      }),
    ).toEqual({
      ianaTimezone: 'Asia/Kolkata',
      businessDayStartsAt: '07:00',
      boundaryDisambiguation: 'reject',
      expectedPolicyVersion: 4,
    });
  });

  it('rejects invalid timezone and clock values before save', () => {
    expect(isValidIanaTimezone('Asia/Kolkata')).toBe(true);
    expect(isValidIanaTimezone('+05:30')).toBe(false);
    expect(isValidIanaTimezone('Mars/Olympus')).toBe(false);
    expect(isValidBusinessDayStart('07:00')).toBe(true);
    expect(isValidBusinessDayStart('24:00')).toBe(false);
    expect(
      buildSiteReportingTimeInput({
        ianaTimezone: 'Mars/Olympus',
        businessDayStartsAt: '07:00',
        expectedPolicyVersion: 0,
      }),
    ).toBeNull();
  });
});
