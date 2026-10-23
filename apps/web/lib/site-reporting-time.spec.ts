import {
  buildSiteReportingTimeInput,
  isValidBusinessDayStart,
  isValidIanaTimezone,
  siteSaveErrorKey,
} from './site-reporting-time';

describe('site reporting time form', () => {
  it('explains rejected saves without discarding entered values or exposing internal errors', () => {
    expect(siteSaveErrorKey(401)).toBe('errorSession');
    expect(siteSaveErrorKey(403)).toBe('errorPermission');
    expect(siteSaveErrorKey(409)).toBe('errorConflict');
    expect(siteSaveErrorKey(400)).toBe('errorValidation');
    expect(siteSaveErrorKey(503)).toBe('errorUnavailable');
    expect(siteSaveErrorKey(418)).toBe('errorSave');
  });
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
