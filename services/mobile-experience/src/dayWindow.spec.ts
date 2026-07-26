import { resolveTimezone, todayWindow } from './dayWindow';

describe('resolveTimezone', () => {
  it('prefers the site timezone', () => {
    expect(resolveTimezone('Asia/Kolkata', 'Europe/London')).toBe('Asia/Kolkata');
  });

  it('falls back to the device timezone when the site has none', () => {
    expect(resolveTimezone(undefined, 'Europe/London')).toBe('Europe/London');
  });

  it('falls back to UTC when neither is known', () => {
    expect(resolveTimezone(undefined, undefined)).toBe('UTC');
  });

  it('rejects a timezone the platform cannot resolve rather than trusting it', () => {
    expect(resolveTimezone('Mars/Olympus', 'Asia/Kolkata')).toBe('Asia/Kolkata');
    expect(resolveTimezone(undefined, '"; DROP TABLE sites; --')).toBe('UTC');
  });
});

describe('todayWindow', () => {
  it('starts at local midnight, not UTC midnight', () => {
    // 02:00 UTC on 26 Jul is 07:30 on 26 Jul in Kolkata, so today began at
    // 18:30 UTC on the 25th.
    const now = new Date('2026-07-26T02:00:00.000Z');
    expect(todayWindow(now, 'Asia/Kolkata')).toEqual({
      from: Date.parse('2026-07-25T18:30:00.000Z'),
      to: now.getTime(),
    });
  });

  it('is the plain UTC day in UTC', () => {
    const now = new Date('2026-07-26T02:00:00.000Z');
    expect(todayWindow(now, 'UTC')).toEqual({
      from: Date.parse('2026-07-26T00:00:00.000Z'),
      to: now.getTime(),
    });
  });

  it('handles a zone behind UTC, where local today started later than UTC today', () => {
    // 02:00 UTC on 26 Jul is 22:00 on 25 Jul in New York, so the local day
    // began at 04:00 UTC on the 25th.
    const now = new Date('2026-07-26T02:00:00.000Z');
    expect(todayWindow(now, 'America/New_York')).toEqual({
      from: Date.parse('2026-07-25T04:00:00.000Z'),
      to: now.getTime(),
    });
  });

  it('returns an empty-but-valid window exactly at local midnight', () => {
    const now = new Date('2026-07-25T18:30:00.000Z'); // 00:00 in Kolkata
    const window = todayWindow(now, 'Asia/Kolkata');
    expect(window.from).toBe(now.getTime());
    expect(window.to).toBe(now.getTime());
  });

  it('falls back to UTC rather than throwing on an unusable zone', () => {
    const now = new Date('2026-07-26T02:00:00.000Z');
    expect(todayWindow(now, 'Mars/Olympus')).toEqual({
      from: Date.parse('2026-07-26T00:00:00.000Z'),
      to: now.getTime(),
    });
  });
});
