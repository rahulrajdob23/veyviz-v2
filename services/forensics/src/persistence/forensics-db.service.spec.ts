import { shouldRunForensicsMigrations } from './forensics-db.service';

describe('forensics migration startup gate', () => {
  it('keeps normal service startup migrations disabled by default', () => {
    expect(shouldRunForensicsMigrations(undefined)).toBe(false);
    expect(shouldRunForensicsMigrations('false')).toBe(false);
    expect(shouldRunForensicsMigrations('0')).toBe(false);
  });

  it('enables migrations only for explicit migration jobs', () => {
    expect(shouldRunForensicsMigrations('true')).toBe(true);
    expect(shouldRunForensicsMigrations('1')).toBe(true);
    expect(shouldRunForensicsMigrations('yes')).toBe(true);
    expect(shouldRunForensicsMigrations('on')).toBe(true);
  });
});
