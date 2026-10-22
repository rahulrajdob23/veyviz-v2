import { getSiteTimezoneOptions } from './site-timezone-options';

describe('site timezone choices', () => {
  it('supports country and city discovery while saving IANA identifiers', () => {
    const options = getSiteTimezoneOptions('en');
    expect(options.find((option) => option.value === 'Europe/London')?.label).toMatch(/United Kingdom.*UK.*London/);
    expect(options.find((option) => option.value === 'Asia/Dubai')?.label).toMatch(/United Arab Emirates.*UAE.*Dubai/);
    expect(options.find((option) => option.value === 'Asia/Kolkata')?.label).toContain('India');
    expect(options.find((option) => option.value === 'America/New_York')?.label).toContain('United States');
    expect(options.some((option) => option.value === 'UTC')).toBe(true);
    expect(new Set(options.map((option) => option.value)).size).toBe(options.length);
  });
});
